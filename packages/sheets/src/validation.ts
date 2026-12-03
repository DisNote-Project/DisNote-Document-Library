import { normalizeCellAddress, parseCellAddress, rangesOverlap } from "./address.js";
import { SHEET_FEATURE_LIMITS, SPREADSHEET_ERRORS, SPREADSHEET_LIMITS, SPREADSHEET_SCHEMA_VERSION } from "./constants.js";
import type { SpreadsheetCell, SpreadsheetWorkbook, Worksheet } from "./model.js";

export interface WorkbookValidationResult {
  ok: boolean;
  issues: string[];
}

export function validateWorkbook(workbook: SpreadsheetWorkbook): WorkbookValidationResult {
  const issues: string[] = [];
  if (!safeJson(workbook)) return { ok: false, issues: [SPREADSHEET_ERRORS.INVALID_WORKBOOK] };
  if (!workbook || typeof workbook !== "object" || !Array.isArray(workbook.sheets) || !workbook.metadata || typeof workbook.id !== "string" || typeof workbook.title !== "string" || typeof workbook.locale !== "string" || typeof workbook.metadata.createdAt !== "string" || typeof workbook.metadata.updatedAt !== "string" || workbook.id.length > 200 || workbook.title.length > 1000 || !Number.isFinite(Date.parse(workbook.metadata.createdAt)) || !Number.isFinite(Date.parse(workbook.metadata.updatedAt))) return { ok: false, issues: [SPREADSHEET_ERRORS.INVALID_WORKBOOK] };
  if (workbook.metadata.tags !== undefined && (!Array.isArray(workbook.metadata.tags) || workbook.metadata.tags.some(tag => typeof tag !== "string"))) return { ok: false, issues: [SPREADSHEET_ERRORS.INVALID_WORKBOOK] };
  if (workbook.schemaVersion !== SPREADSHEET_SCHEMA_VERSION || !workbook.id || !workbook.title || !Number.isInteger(workbook.revision) || workbook.revision < 1) issues.push(SPREADSHEET_ERRORS.INVALID_WORKBOOK);
  if (!Array.isArray(workbook.sheets) || workbook.sheets.length < 1 || workbook.sheets.length > SPREADSHEET_LIMITS.MAX_SHEETS) issues.push(SPREADSHEET_ERRORS.INVALID_WORKBOOK);
  const ids = new Set<string>();
  const names = new Set<string>();
  let cellCount = 0;
  for (const sheet of workbook.sheets ?? []) {
    if (!sheet || typeof sheet !== "object" || typeof sheet.name !== "string" || typeof sheet.id !== "string" || !sheet.cells || typeof sheet.cells !== "object" || Array.isArray(sheet.cells)) return { ok: false, issues: [SPREADSHEET_ERRORS.INVALID_SHEET] };
    const key = sheet.name.trim().toLocaleLowerCase();
    if (sheet.name.length > 31 || /[\\/?*[\]:]/u.test(sheet.name)) issues.push(SPREADSHEET_ERRORS.INVALID_SHEET);
    if (!sheet.id || !sheet.name.trim() || ids.has(sheet.id) || names.has(key)) issues.push(SPREADSHEET_ERRORS.DUPLICATE_SHEET);
    ids.add(sheet.id);
    names.add(key);
    issues.push(...validateSheet(sheet));
    cellCount += Object.keys(sheet.cells).length;
  }
  if (!ids.has(workbook.activeSheetId)) issues.push(SPREADSHEET_ERRORS.INVALID_WORKBOOK);
  if (!workbook.sheets.some(sheet => !sheet.hidden)) issues.push(SPREADSHEET_ERRORS.INVALID_SHEET);
  if (workbook.namedRanges !== undefined) {
    if (!Array.isArray(workbook.namedRanges) || workbook.namedRanges.length > SHEET_FEATURE_LIMITS.MAX_NAMES) issues.push(SPREADSHEET_ERRORS.INVALID_NAME);
    else { const seen = new Set<string>(); for (const item of workbook.namedRanges) {
      try { const sheet = workbook.sheets.find(sheet => sheet.id === item.sheetId), name = item.name.toLowerCase(); if (!sheet || !/^[A-Za-z_][A-Za-z0-9_.]{0,63}$/u.test(item.name) || /^(?:TRUE|FALSE|R|C)$/iu.test(item.name) || seen.has(name) || !validRange(item.range, sheet)) throw new Error();
        try { parseCellAddress(item.name); issues.push(SPREADSHEET_ERRORS.INVALID_NAME); } catch { /* A name must not shadow an A1 address. */ }
        seen.add(name);
      } catch { issues.push(SPREADSHEET_ERRORS.INVALID_NAME); }
    } }
  }
  if (cellCount > SPREADSHEET_LIMITS.MAX_CELLS) issues.push(SPREADSHEET_ERRORS.LIMIT_EXCEEDED);
  return { ok: issues.length === 0, issues: [...new Set(issues)] };
}

export function assertWorkbook(workbook: SpreadsheetWorkbook): SpreadsheetWorkbook {
  const result = validateWorkbook(workbook);
  if (!result.ok) throw new Error(result.issues.join(","));
  return workbook;
}

function validateSheet(sheet: Worksheet): string[] {
  const issues: string[] = [];
  if (!Number.isInteger(sheet.rowCount) || !Number.isInteger(sheet.columnCount) || sheet.rowCount < 1 || sheet.columnCount < 1 || sheet.rowCount > SPREADSHEET_LIMITS.MAX_ROWS || sheet.columnCount > SPREADSHEET_LIMITS.MAX_COLUMNS) issues.push(SPREADSHEET_ERRORS.INVALID_SHEET);
  for (const [address, cell] of Object.entries(sheet.cells)) {
    try {
      if (normalizeCellAddress(address) !== address || !validCell(cell)) issues.push(SPREADSHEET_ERRORS.INVALID_ADDRESS);
      const coordinate = parseCellAddress(address);
      if (coordinate.row > sheet.rowCount || coordinate.column > sheet.columnCount) issues.push(SPREADSHEET_ERRORS.INVALID_ADDRESS);
    } catch {
      issues.push(SPREADSHEET_ERRORS.INVALID_ADDRESS);
    }
  }
  const ranges = sheet.mergedCells ?? [];
  if (sheet.protection !== undefined && (!sheet.protection || typeof sheet.protection.enabled !== "boolean" || !Array.isArray(sheet.protection.ranges) || sheet.protection.ranges.length > SHEET_FEATURE_LIMITS.MAX_RULES || sheet.protection.ranges.some(range => !validRange(range, sheet)))) issues.push(SPREADSHEET_ERRORS.INVALID_SHEET);
  if (sheet.validations !== undefined) {
    if (!Array.isArray(sheet.validations) || sheet.validations.length > SHEET_FEATURE_LIMITS.MAX_RULES) return [SPREADSHEET_ERRORS.INVALID_SHEET];
    const ids = new Set<string>();
    for (const rule of sheet.validations) {
      if (!rule || typeof rule.id !== "string" || !rule.id || ids.has(rule.id) || !validRange(rule.range, sheet) || (rule.allowBlank !== undefined && typeof rule.allowBlank !== "boolean")) { issues.push(SPREADSHEET_ERRORS.INVALID_SHEET); continue; }
      ids.add(rule.id);
      if (rule.kind === "list") { if (!Array.isArray(rule.values) || !rule.values.length || rule.values.length > 256 || rule.values.some(value => typeof value !== "string" || value.length > 200)) issues.push(SPREADSHEET_ERRORS.INVALID_SHEET); }
      else if (rule.kind === "number") { if ((rule.minimum !== undefined && !Number.isFinite(rule.minimum)) || (rule.maximum !== undefined && !Number.isFinite(rule.maximum)) || (rule.minimum !== undefined && rule.maximum !== undefined && rule.minimum > rule.maximum)) issues.push(SPREADSHEET_ERRORS.INVALID_SHEET); }
      else if (rule.kind === "date") { if ([rule.minimum, rule.maximum].some(value => value !== undefined && (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(value) || !Number.isFinite(Date.parse(value)))) || (rule.minimum && rule.maximum && rule.minimum > rule.maximum)) issues.push(SPREADSHEET_ERRORS.INVALID_SHEET); }
      else issues.push(SPREADSHEET_ERRORS.INVALID_SHEET);
    }
  }
  if (sheet.analyses !== undefined) {
    if (!Array.isArray(sheet.analyses) || sheet.analyses.length > SHEET_FEATURE_LIMITS.MAX_ANALYSES) return [SPREADSHEET_ERRORS.INVALID_SHEET];
    const ids = new Set<string>();
    for (const item of sheet.analyses) {
      if (!item || typeof item.id !== "string" || !item.id || ids.has(item.id) || typeof item.title !== "string" || !item.title.trim() || item.title.length > 200 || !["chart", "pivot"].includes(item.kind) || !["sum", "count", "average", "min", "max"].includes(item.aggregate) || !validRange(item.range, sheet)) { issues.push(SPREADSHEET_ERRORS.INVALID_SHEET); continue; }
      ids.add(item.id); const start = parseCellAddress(item.range.start), end = parseCellAddress(item.range.end);
      if ([item.rowColumn, item.valueColumn, ...(item.columnColumn === undefined ? [] : [item.columnColumn])].some(column => !Number.isInteger(column) || column < start.column || column > end.column) || (item.chartType !== undefined && !["bar", "line", "pie"].includes(item.chartType))) issues.push(SPREADSHEET_ERRORS.INVALID_SHEET);
    }
  }
  if (!Array.isArray(ranges) || ranges.length > 10000) return [SPREADSHEET_ERRORS.LIMIT_EXCEEDED];
  for (const [key, maximum] of [["frozenRows", sheet.rowCount], ["frozenColumns", sheet.columnCount]] as const) if (sheet[key] !== undefined && (!Number.isInteger(sheet[key]) || sheet[key]! < 0 || sheet[key]! > maximum)) issues.push(SPREADSHEET_ERRORS.INVALID_SHEET);
  for (const [key, maximum] of [["rows", sheet.rowCount], ["columns", sheet.columnCount]] as const) {
    if (sheet[key] !== undefined && !Array.isArray(sheet[key])) return [SPREADSHEET_ERRORS.INVALID_SHEET];
    const seen = new Set<number>();
    for (const dimension of sheet[key] ?? []) {
      if (!dimension || !Number.isInteger(dimension.index) || dimension.index < 1 || dimension.index > maximum || seen.has(dimension.index) || (dimension.size !== undefined && (!Number.isFinite(dimension.size) || dimension.size <= 0 || dimension.size > 2000))) issues.push(SPREADSHEET_ERRORS.INVALID_SHEET);
      seen.add(dimension.index);
    }
  }
  if (sheet.conditionalFormats !== undefined) {
    if (!Array.isArray(sheet.conditionalFormats) || sheet.conditionalFormats.length > 256) return [SPREADSHEET_ERRORS.INVALID_SHEET];
    for (const rule of sheet.conditionalFormats) {
      try { const start = parseCellAddress(rule.range.start), end = parseCellAddress(rule.range.end); if (start.row > end.row || start.column > end.column || end.row > sheet.rowCount || end.column > sheet.columnCount || !validCell({ value: rule.criterion, style: rule.style })) issues.push(SPREADSHEET_ERRORS.INVALID_SHEET); }
      catch { issues.push(SPREADSHEET_ERRORS.INVALID_SHEET); }
    }
  }
  for (let index = 0; index < ranges.length; index += 1) {
    try {
      const start = parseCellAddress(ranges[index]!.start), end = parseCellAddress(ranges[index]!.end);
      if (start.row > end.row || start.column > end.column || end.row > sheet.rowCount || end.column > sheet.columnCount) issues.push(SPREADSHEET_ERRORS.INVALID_SHEET);
      if (ranges.slice(index + 1).some((range) => rangesOverlap(ranges[index]!, range))) issues.push(SPREADSHEET_ERRORS.INVALID_SHEET);
    } catch {
      issues.push(SPREADSHEET_ERRORS.INVALID_SHEET);
    }
  }
  return issues;
}

function validRange(range: import("./model.js").CellRange, sheet: Worksheet): boolean {
  try { const a = parseCellAddress(range.start), b = parseCellAddress(range.end); return a.row <= b.row && a.column <= b.column && b.row <= sheet.rowCount && b.column <= sheet.columnCount; } catch { return false; }
}

function safeJson(value: unknown, depth = 0): boolean {
  if (depth > 32) return false;
  if (value === null || typeof value === "string" || typeof value === "boolean" || value === undefined) return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object") return false;
  if (Array.isArray(value)) return value.length <= SPREADSHEET_LIMITS.MAX_CELLS && value.every(item => item !== undefined && safeJson(item, depth + 1));
  if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) return false;
  return Object.entries(value).every(([key, item]) => key !== "__proto__" && key !== "constructor" && key !== "prototype" && safeJson(item, depth + 1));
}

function validCell(cell: SpreadsheetCell): boolean {
  if (!cell || typeof cell !== "object") return false;
  if (cell.formula !== undefined && (typeof cell.formula !== "string" || !cell.formula.startsWith("=") || cell.formula.length > SPREADSHEET_LIMITS.MAX_FORMULA_LENGTH)) return false;
  if (typeof cell.value === "string" && cell.value.length > 32767) return false;
  if (cell.note !== undefined && (typeof cell.note !== "string" || cell.note.length > 32767)) return false;
  if (cell.style !== undefined) {
    if (!cell.style || typeof cell.style !== "object" || Array.isArray(cell.style)) return false;
    for (const key of ["bold", "italic", "underline", "wrap"] as const) if (cell.style[key] !== undefined && typeof cell.style[key] !== "boolean") return false;
    for (const key of ["textColor", "fillColor"] as const) if (cell.style[key] !== undefined && (typeof cell.style[key] !== "string" || !/^#[0-9a-f]{6}$/iu.test(cell.style[key]!))) return false;
    if (cell.style.horizontalAlign !== undefined && !["left", "center", "right"].includes(cell.style.horizontalAlign)) return false;
    if (cell.style.verticalAlign !== undefined && !["top", "middle", "bottom"].includes(cell.style.verticalAlign)) return false;
    if (cell.style.numberFormat !== undefined && (typeof cell.style.numberFormat !== "string" || cell.style.numberFormat.length > 200)) return false;
    if (cell.style.fontSize !== undefined && (!Number.isFinite(cell.style.fontSize) || cell.style.fontSize < 6 || cell.style.fontSize > 96)) return false;
    if (cell.style.fontFamily !== undefined && (typeof cell.style.fontFamily !== "string" || !/^[\p{L}0-9 ,.'_-]{1,100}$/u.test(cell.style.fontFamily))) return false;
    if (cell.style.border !== undefined && (!cell.style.border || !/^#[0-9a-f]{6}$/iu.test(cell.style.border.color) || !["thin", "medium", "dashed"].includes(cell.style.border.style))) return false;
  }
  if (cell.value !== undefined && cell.value !== null && !["string", "number", "boolean"].includes(typeof cell.value)) return false;
  return !(typeof cell.value === "number" && !Number.isFinite(cell.value));
}
