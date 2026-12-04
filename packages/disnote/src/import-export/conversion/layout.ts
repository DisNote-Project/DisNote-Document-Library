import { DOCUMENT_CONVERSION_ERRORS, type OCRDocumentLayout, type OCRResult, type OCRReview } from "./model.js";

export const OCR_LAYOUT_LIMITS = { MAX_PAGES: 500, MAX_REGIONS: 50_000, MAX_REGION_TEXT: 100_000 } as const;

export function validateOCRResult(result: OCRResult, reviewThreshold = 0.8): OCRReview {
  if (!Number.isFinite(reviewThreshold) || reviewThreshold < 0 || reviewThreshold > 1) throw new Error(DOCUMENT_CONVERSION_ERRORS.INVALID);
  if (result.confidence !== undefined && (!Number.isFinite(result.confidence) || result.confidence < 0 || result.confidence > 1)) throw new Error(DOCUMENT_CONVERSION_ERRORS.INVALID);
  if (result.pages !== undefined && (!Number.isInteger(result.pages) || result.pages < 1 || result.pages > OCR_LAYOUT_LIMITS.MAX_PAGES)) throw new Error(DOCUMENT_CONVERSION_ERRORS.INVALID);
  if (!result.layout) return { required: result.confidence !== undefined && result.confidence < reviewThreshold, lowConfidenceRegionIds: [], handwritingRegionIds: [], tableRegionIds: [] };
  validateLayout(result.layout);
  const regions = result.layout.pages.flatMap(page => page.regions), lowConfidenceRegionIds = regions.filter(region => region.confidence < reviewThreshold).map(region => region.id), handwritingRegionIds = regions.filter(region => region.kind === "handwriting").map(region => region.id), tableRegionIds = regions.filter(region => region.kind === "table-cell").map(region => region.id);
  return { required: lowConfidenceRegionIds.length > 0 || handwritingRegionIds.length > 0 || (result.confidence !== undefined && result.confidence < reviewThreshold), lowConfidenceRegionIds, handwritingRegionIds, tableRegionIds };
}

function validateLayout(layout: OCRDocumentLayout): void {
  if (!Array.isArray(layout.pages) || layout.pages.length < 1 || layout.pages.length > OCR_LAYOUT_LIMITS.MAX_PAGES) throw new Error(DOCUMENT_CONVERSION_ERRORS.INVALID);
  const ids = new Set<string>(); let regionCount = 0;
  layout.pages.forEach((page, pageIndex) => {
    if (page.page !== pageIndex + 1 || !Number.isFinite(page.width) || !Number.isFinite(page.height) || page.width <= 0 || page.height <= 0 || !Array.isArray(page.regions)) throw new Error(DOCUMENT_CONVERSION_ERRORS.INVALID);
    regionCount += page.regions.length; if (regionCount > OCR_LAYOUT_LIMITS.MAX_REGIONS) throw new Error(DOCUMENT_CONVERSION_ERRORS.LIMIT);
    for (const region of page.regions) {
      if (!region.id || ids.has(region.id) || !region.text || region.text.length > OCR_LAYOUT_LIMITS.MAX_REGION_TEXT || !["heading", "paragraph", "list-item", "table-cell", "handwriting", "image-caption"].includes(region.kind) || !Number.isFinite(region.confidence) || region.confidence < 0 || region.confidence > 1) throw new Error(DOCUMENT_CONVERSION_ERRORS.INVALID);
      ids.add(region.id); const { x, y, width, height } = region.box;
      if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > page.width || y + height > page.height) throw new Error(DOCUMENT_CONVERSION_ERRORS.INVALID);
      if (region.kind === "table-cell" && (![region.row, region.column, region.rowSpan ?? 1, region.columnSpan ?? 1].every(value => Number.isInteger(value) && value! >= 0))) throw new Error(DOCUMENT_CONVERSION_ERRORS.INVALID);
    }
  });
}
