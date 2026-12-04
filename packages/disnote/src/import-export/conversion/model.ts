import type { DocxDiagnostic } from "../docx/model.js";
import type { InteropWarning } from "../warnings.js";

export const DOCUMENT_CONVERSION_ERRORS = {
  EMPTY: "document-conversion-empty-result",
  INVALID: "document-conversion-invalid-input",
  LIMIT: "document-conversion-limit-exceeded",
  OCR_REQUIRED: "document-conversion-ocr-provider-required",
  AI_REQUIRED: "document-conversion-ai-provider-required",
  UNSUPPORTED: "document-conversion-unsupported-media",
} as const;

export const DOCUMENT_CONVERSION_LIMITS = {
  MAX_MARKDOWN_CHARACTERS: 2_000_000,
  MAX_MEDIA_BYTES: 30 * 1024 * 1024,
} as const;

export type OcrMediaType = "image/jpeg" | "image/png" | "image/webp" | "image/gif" | "application/pdf";

export interface OCRInput {
  bytes: Uint8Array;
  mediaType: OcrMediaType;
  fileName?: string;
  languageHints?: readonly string[];
}

export interface OCRResult {
  markdown: string;
  confidence?: number;
  pages?: number;
  provider?: string;
  warnings?: readonly string[];
  layout?: OCRDocumentLayout;
}

export interface OCRBoundingBox { x: number; y: number; width: number; height: number }
export type OCRRegionKind = "heading" | "paragraph" | "list-item" | "table-cell" | "handwriting" | "image-caption";
export interface OCRRegion { id: string; kind: OCRRegionKind; text: string; confidence: number; box: OCRBoundingBox; row?: number; column?: number; rowSpan?: number; columnSpan?: number }
export interface OCRPageLayout { page: number; width: number; height: number; regions: OCRRegion[] }
export interface OCRDocumentLayout { pages: OCRPageLayout[] }
export interface OCRReview { required: boolean; lowConfidenceRegionIds: string[]; handwritingRegionIds: string[]; tableRegionIds: string[] }

export interface OCRProvider {
  recognize(input: OCRInput, signal?: AbortSignal): Promise<OCRResult>;
}

export interface MarkdownAITransformer {
  transform(input: { markdown: string; instruction: string; source: "markdown" | "docx" | "ocr"; signal?: AbortSignal }): Promise<{ markdown: string; provider?: string; warnings?: readonly string[] }>;
}

export type DocumentConversionInput =
  | { kind: "markdown"; markdown: string }
  | { kind: "docx"; bytes: Uint8Array }
  | { kind: "image"; bytes: Uint8Array; mediaType: Exclude<OcrMediaType, "application/pdf">; fileName?: string }
  | { kind: "pdf"; bytes: Uint8Array; fileName?: string };

export type DocumentConversionTarget = "markdown" | "docx";
export type DocumentConversionMode = "deterministic" | "ocr" | "ai" | "auto";

export interface DocumentConversionOptions {
  mode?: DocumentConversionMode;
  aiInstruction?: string;
  languageHints?: readonly string[];
  signal?: AbortSignal;
  now?: string;
}

export interface DocumentConversionResult {
  target: DocumentConversionTarget;
  markdown: string;
  bytes?: Uint8Array;
  source: "markdown" | "embedded-canonical" | "wordprocessingml" | "ocr";
  stages: readonly ("deterministic" | "ocr" | "ai")[];
  diagnostics: DocxDiagnostic[];
  warnings: (InteropWarning | string)[];
  provider?: string;
  confidence?: number;
  pages?: number;
  ocrReview?: OCRReview;
}
