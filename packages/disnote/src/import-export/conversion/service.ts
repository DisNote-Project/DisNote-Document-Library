import { convertDocxToMarkdown, convertMarkdownToDocx } from "../docx/pipeline.js";
import type { MarkdownAITransformer, OCRProvider, DocumentConversionInput, DocumentConversionOptions, DocumentConversionResult, DocumentConversionTarget } from "./model.js";
import { DOCUMENT_CONVERSION_ERRORS, DOCUMENT_CONVERSION_LIMITS } from "./model.js";
import { validateOCRResult } from "./layout.js";

export interface DocumentConversionServiceOptions {
  ocr?: OCRProvider;
  ai?: MarkdownAITransformer;
}

export class DocumentConversionService {
  constructor(private readonly providers: DocumentConversionServiceOptions = {}) {}

  async convert(input: DocumentConversionInput, target: DocumentConversionTarget, options: DocumentConversionOptions = {}): Promise<DocumentConversionResult> {
    const mode = options.mode ?? "auto";
    assertInput(input);
    const base = await this.toMarkdown(input, options);
    let markdown = base.markdown, provider = base.provider;
    const stages: ("deterministic" | "ocr" | "ai")[] = [...base.stages];
    const warnings = [...base.warnings];
    if (mode === "ai" || (mode === "auto" && this.providers.ai)) {
      if (!this.providers.ai) throw new Error(DOCUMENT_CONVERSION_ERRORS.AI_REQUIRED);
      const transformed = await this.providers.ai.transform({ markdown, instruction: options.aiInstruction?.trim() || "Normalize this content into loss-minimizing DisNote Markdown.", source: input.kind === "docx" ? "docx" : input.kind === "markdown" ? "markdown" : "ocr", ...(options.signal ? { signal: options.signal } : {}) });
      markdown = transformed.markdown;
      provider = transformed.provider ?? provider;
      warnings.push(...(transformed.warnings ?? []));
      stages.push("ai");
    }
    assertMarkdown(markdown);
    if (target === "markdown") return { ...base, target, markdown, stages, warnings, ...(provider ? { provider } : {}) };
    const docx = convertMarkdownToDocx(markdown, options.now ? { now: options.now } : {});
    return { ...base, target, markdown, bytes: docx.bytes, stages, diagnostics: [...base.diagnostics, ...docx.diagnostics], warnings: [...warnings, ...docx.warnings], ...(provider ? { provider } : {}) };
  }

  private async toMarkdown(input: DocumentConversionInput, options: DocumentConversionOptions): Promise<Omit<DocumentConversionResult, "target">> {
    const mode = options.mode ?? "auto";
    if (input.kind === "markdown") {
      assertMarkdown(input.markdown);
      return { markdown: input.markdown, source: "markdown", stages: ["deterministic"], diagnostics: [], warnings: [] };
    }
    if (input.kind === "docx") {
      const converted = convertDocxToMarkdown(input.bytes, options.now ? { now: options.now } : {});
      return { markdown: converted.markdown, source: converted.source, stages: ["deterministic"], diagnostics: converted.diagnostics, warnings: converted.warnings };
    }
    if (mode === "deterministic" || !this.providers.ocr) throw new Error(DOCUMENT_CONVERSION_ERRORS.OCR_REQUIRED);
    const recognized = await this.providers.ocr.recognize({ bytes: input.bytes, mediaType: input.kind === "pdf" ? "application/pdf" : input.mediaType, ...(input.fileName ? { fileName: input.fileName } : {}), ...(options.languageHints ? { languageHints: options.languageHints } : {}) }, options.signal);
    assertMarkdown(recognized.markdown);
    const ocrReview = validateOCRResult(recognized);
    return { markdown: recognized.markdown, source: "ocr", stages: ["ocr"], diagnostics: [], warnings: [...(recognized.warnings ?? [])], ...(recognized.provider ? { provider: recognized.provider } : {}), ...(recognized.confidence !== undefined ? { confidence: recognized.confidence } : {}), ...(recognized.pages !== undefined ? { pages: recognized.pages } : {}), ...(recognized.layout || ocrReview.required ? { ocrReview } : {}) };
  }
}

function assertInput(input: DocumentConversionInput): void {
  if (input.kind === "markdown") return assertMarkdown(input.markdown);
  if (!(input.bytes instanceof Uint8Array) || input.bytes.byteLength === 0) throw new Error(DOCUMENT_CONVERSION_ERRORS.INVALID);
  if (input.bytes.byteLength > DOCUMENT_CONVERSION_LIMITS.MAX_MEDIA_BYTES) throw new Error(DOCUMENT_CONVERSION_ERRORS.LIMIT);
}

function assertMarkdown(markdown: string): void {
  if (!markdown.trim()) throw new Error(DOCUMENT_CONVERSION_ERRORS.EMPTY);
  if (markdown.length > DOCUMENT_CONVERSION_LIMITS.MAX_MARKDOWN_CHARACTERS) throw new Error(DOCUMENT_CONVERSION_ERRORS.LIMIT);
}
