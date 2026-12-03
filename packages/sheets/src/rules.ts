import { expandCellRange, rangesOverlap } from "./address.js";
import { SPREADSHEET_ERRORS, SPREADSHEET_LIMITS } from "./constants.js";
import { createWorkbookEvaluator } from "./formula.js";
import type { CellRange, CellScalar, SheetValidationRule, SpreadsheetWorkbook, Worksheet } from "./model.js";

export function inRange(address: string, range: CellRange): boolean { return rangesOverlap({ start: address, end: address }, range); }
export function protectedCell(sheet: Worksheet, address: string): boolean { return !!sheet.protection?.enabled && sheet.protection.ranges.some(range => inRange(address, range)); }
export function protectedWorkbookChanged(before: SpreadsheetWorkbook, after: SpreadsheetWorkbook): boolean {
  if (before.sheets.some(sheet => sheet.protection?.enabled) && JSON.stringify(before.namedRanges) !== JSON.stringify(after.namedRanges)) return true;
  return before.sheets.some(sheet => {
    const next = after.sheets.find(item => item.id === sheet.id);
    if (JSON.stringify(sheet.protection) !== JSON.stringify(next?.protection)) return true;
    if (!sheet.protection?.enabled) return false;
    if (!next || sheet.rowCount !== next.rowCount || sheet.columnCount !== next.columnCount || sheet.name !== next.name || JSON.stringify(sheet.mergedCells) !== JSON.stringify(next.mergedCells)) return true;
    return [...new Set([...Object.keys(sheet.cells), ...Object.keys(next.cells)])].some(address => protectedCell(sheet, address) && JSON.stringify(sheet.cells[address]) !== JSON.stringify(next.cells[address]));
  }) || after.sheets.some(sheet => !before.sheets.some(old => old.id === sheet.id) && sheet.protection?.enabled);
}

export function validationRulesChanged(before: SpreadsheetWorkbook, after: SpreadsheetWorkbook): boolean { return before.sheets.some(sheet => JSON.stringify(sheet.validations ?? []) !== JSON.stringify(after.sheets.find(item => item.id === sheet.id)?.validations ?? [])) || after.sheets.some(sheet => !before.sheets.some(old => old.id === sheet.id) && !!sheet.validations?.length); }
export function validRuleValue(value: CellScalar, rule: SheetValidationRule): boolean {
  if (value === null || value === "") return rule.allowBlank !== false;
  if (rule.kind === "list") return rule.values.includes(String(value));
  if (rule.kind === "number") return typeof value === "number" && (rule.minimum === undefined || value >= rule.minimum) && (rule.maximum === undefined || value <= rule.maximum);
  if (typeof value === "number") { try { value = new Date(Date.UTC(1899, 11, 31) + (value >= 60 ? value - 1 : value) * 86400000).toISOString().slice(0, 10); } catch { return false; } }
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) return false;
  return (rule.minimum === undefined || value >= rule.minimum) && (rule.maximum === undefined || value <= rule.maximum);
}
export function assertDataValidation(workbook: SpreadsheetWorkbook): void {
  const evaluator = createWorkbookEvaluator(workbook); let count = 0;
  for (const sheet of workbook.sheets) for (const rule of sheet.validations ?? []) {
    const addresses = expandCellRange(rule.range); count += addresses.length;
    if (count > SPREADSHEET_LIMITS.MAX_FORMULA_RANGE_CELLS) throw new Error(SPREADSHEET_ERRORS.LIMIT_EXCEEDED);
    for (const address of addresses) { const result = evaluator.cell(sheet.id, address); if (result.error || !validRuleValue(result.value, rule)) throw new Error(SPREADSHEET_ERRORS.DATA_VALIDATION); }
  }
}
