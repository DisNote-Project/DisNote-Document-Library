import { test } from "node:test";
import assert from "node:assert/strict";
import { createMarkdownAITransformer, createStructuredVisionOCRProvider, createVisionOCRProvider, DocumentConversionService } from "../src/import-export/conversion/index.js";
import { convertDocxToMarkdown } from "../src/import-export/docx/index.js";

test("deterministic DisNote Markdown and DOCX conversion works without AI", async () => {
  const service = new DocumentConversionService();
  const exported = await service.convert({ kind: "markdown", markdown: "# Title\n\n- Stable content" }, "docx", { mode: "deterministic", now: "2026-12-03T00:00:00.000Z" });
  assert.ok(exported.bytes && exported.bytes.byteLength > 100);
  assert.deepEqual(exported.stages, ["deterministic"]);
  const imported = await service.convert({ kind: "docx", bytes: exported.bytes! }, "markdown", { mode: "deterministic" });
  assert.equal(imported.source, "embedded-canonical");
  assert.match(imported.markdown, /Title/u);
  assert.match(imported.markdown, /Stable content/u);
});

test("vision OCR and AI normalization compose through provider-neutral interfaces", async () => {
  const calls: string[] = [];
  const client = { async complete(request: { messages: readonly unknown[] }) {
    calls.push(JSON.stringify(request.messages));
    return { text: calls.length === 1 ? "```markdown\n# Hóa đơn\n\nTổng: 100.000 đ\n```" : "# Hóa đơn\n\n**Tổng:** 100.000 đ", provider: "gemini" as const, model: "vision-model" };
  } };
  const service = new DocumentConversionService({ ocr: createVisionOCRProvider(client), ai: createMarkdownAITransformer(client) });
  const result = await service.convert({ kind: "image", bytes: new Uint8Array([1, 2, 3]), mediaType: "image/png" }, "markdown", { mode: "auto", languageHints: ["vi"] });
  assert.deepEqual(result.stages, ["ocr", "ai"]);
  assert.equal(result.provider, "gemini:vision-model");
  assert.match(result.markdown, /\*\*Tổng:\*\*/u);
  assert.equal(calls.some(call => call.includes("image/png")), true);
});

test("custom OCR providers support scanned PDF to DOCX and surface provenance", async () => {
  const service = new DocumentConversionService({ ocr: { async recognize(input) { assert.equal(input.mediaType, "application/pdf"); return { markdown: "# Scan\n\nPage one", provider: "local-tesseract", confidence: 0.97, pages: 1, warnings: ["layout-reviewed"] }; } } });
  const result = await service.convert({ kind: "pdf", bytes: new Uint8Array([37, 80, 68, 70]) }, "docx", { mode: "ocr" });
  assert.equal(result.provider, "local-tesseract");
  assert.equal(result.confidence, 0.97);
  assert.equal(result.pages, 1);
  assert.deepEqual(result.stages, ["ocr"]);
  assert.equal(result.warnings.includes("layout-reviewed"), true);
  assert.match(convertDocxToMarkdown(result.bytes!).markdown, /Page one/u);
});

test("conversion requires explicit OCR/AI capabilities and rejects empty content", async () => {
  const service = new DocumentConversionService();
  await assert.rejects(service.convert({ kind: "image", bytes: new Uint8Array([1]), mediaType: "image/jpeg" }, "markdown", { mode: "ocr" }), /ocr-provider-required/);
  await assert.rejects(service.convert({ kind: "markdown", markdown: "# Valid" }, "markdown", { mode: "ai" }), /ai-provider-required/);
  await assert.rejects(service.convert({ kind: "markdown", markdown: "   " }, "markdown"), /empty-result/);
});

test("structured OCR retains table and handwriting regions and requires human review", async () => {
  const client = { async complete() { return { text: JSON.stringify({ markdown: "| Item | Value |\n|---|---|\n| Handwritten | 42 |", confidence: 0.83, layout: { pages: [{ page: 1, width: 1000, height: 1400, regions: [{ id: "cell-1", kind: "table-cell", text: "Item", confidence: 0.99, box: { x: 10, y: 10, width: 300, height: 100 }, row: 0, column: 0, rowSpan: 1, columnSpan: 1 }, { id: "hand-1", kind: "handwriting", text: "42", confidence: 0.62, box: { x: 400, y: 120, width: 100, height: 80 } }] }] } }), provider: "openai-compatible" as const, model: "vision" }; } };
  const service = new DocumentConversionService({ ocr: createStructuredVisionOCRProvider(client) });
  const result = await service.convert({ kind: "image", bytes: new Uint8Array([1, 2]), mediaType: "image/png" }, "markdown", { mode: "ocr" });
  assert.equal(result.ocrReview?.required, true);
  assert.deepEqual(result.ocrReview?.lowConfidenceRegionIds, ["hand-1"]);
  assert.deepEqual(result.ocrReview?.handwritingRegionIds, ["hand-1"]);
  assert.deepEqual(result.ocrReview?.tableRegionIds, ["cell-1"]);
});
