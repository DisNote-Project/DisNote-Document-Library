import { expandCellRange, formatCellAddress, parseCellAddress } from "./address.js";
import { applyWorkbookCommands } from "./commands.js";
import { SHEET_FEATURE_LIMITS, SPREADSHEET_ERRORS, SPREADSHEET_LIMITS } from "./constants.js";
import { createWorkbookEvaluator } from "./formula.js";
import type { CellRange, NamedSheetRange, SavedSheetAnalysis, SheetValidationRule, SpreadsheetWorkbook, Worksheet } from "./model.js";
import { assertWorkbook } from "./validation.js";
import { rewriteReferences } from "./references.js";
import { assertDataValidation } from "./rules.js";
export { inRange, protectedCell, protectedWorkbookChanged } from "./rules.js";

export function normalizedRange(range: CellRange): CellRange {
  const a = parseCellAddress(range.start), b = parseCellAddress(range.end);
  return { start: formatCellAddress(Math.min(a.row, b.row), Math.min(a.column, b.column)), end: formatCellAddress(Math.max(a.row, b.row), Math.max(a.column, b.column)) };
}

export function updateWorksheet(workbook: SpreadsheetWorkbook, sheetId: string, change: (sheet: Worksheet) => void): SpreadsheetWorkbook {
  const next = structuredClone(workbook), sheet = next.sheets.find(item => item.id === sheetId);
  if (!sheet) throw new Error(SPREADSHEET_ERRORS.SHEET_NOT_FOUND);
  change(sheet); next.revision += 1; next.metadata.updatedAt = new Date().toISOString(); assertWorkbook(next); assertDataValidation(next); return next;
}
export function cloneWorksheet(workbook: SpreadsheetWorkbook, sheetId: string, id: string, name: string): SpreadsheetWorkbook {
  const next = structuredClone(workbook), source = next.sheets.find(sheet => sheet.id === sheetId);
  if (!source || next.sheets.length >= SPREADSHEET_LIMITS.MAX_SHEETS) throw new Error(SPREADSHEET_ERRORS.INVALID_SHEET);
  const copy = { ...structuredClone(source), id, name, hidden: false };
  for (const cell of Object.values(copy.cells)) if (cell.formula) cell.formula = rewriteReferences(cell.formula, reference => ({ row: reference.row, column: reference.column, ...(reference.sheet?.toLowerCase() === source.name.toLowerCase() ? { sheet: name } : {}) }));
  next.sheets.splice(next.sheets.indexOf(source) + 1, 0, copy); next.activeSheetId = id; next.revision += 1; next.metadata.updatedAt = new Date().toISOString(); return assertWorkbook(next);
}
export function moveWorksheet(workbook: SpreadsheetWorkbook, sheetId: string, direction: -1 | 1): SpreadsheetWorkbook {
  const next = structuredClone(workbook), index = next.sheets.findIndex(sheet => sheet.id === sheetId), target = index + direction;
  if (index < 0 || target < 0 || target >= next.sheets.length) throw new Error(SPREADSHEET_ERRORS.INVALID_SHEET);
  [next.sheets[index], next.sheets[target]] = [next.sheets[target]!, next.sheets[index]!]; next.revision += 1; next.metadata.updatedAt = new Date().toISOString(); return assertWorkbook(next);
}
export function setWorksheetHidden(workbook: SpreadsheetWorkbook, sheetId: string, hidden: boolean): SpreadsheetWorkbook {
  const next = updateWorksheet(workbook, sheetId, sheet => { sheet.hidden = hidden; });
  const visible = next.sheets.filter(sheet => !sheet.hidden); if (!visible.length) throw new Error(SPREADSHEET_ERRORS.LAST_SHEET);
  if (next.activeSheetId === sheetId && hidden) next.activeSheetId = visible[0]!.id;
  return next;
}
export function saveNamedRange(workbook: SpreadsheetWorkbook, input: NamedSheetRange | { name: string; remove: true }): SpreadsheetWorkbook {
  const next = structuredClone(workbook);
  next.namedRanges = (next.namedRanges ?? []).filter(range => range.name.toLowerCase() !== input.name.toLowerCase());
  if (!("remove" in input)) next.namedRanges.push({ ...input, range: normalizedRange(input.range) });
  next.revision += 1; next.metadata.updatedAt = new Date().toISOString(); return assertWorkbook(next);
}
export function saveSheetAnalysis(workbook: SpreadsheetWorkbook, sheetId: string, analysis: SavedSheetAnalysis): SpreadsheetWorkbook {
  return updateWorksheet(workbook, sheetId, sheet => { sheet.analyses = [...(sheet.analyses ?? []).filter(item => item.id !== analysis.id), { ...analysis, range: normalizedRange(analysis.range) }]; });
}
export function saveValidation(workbook: SpreadsheetWorkbook, sheetId: string, rule: SheetValidationRule): SpreadsheetWorkbook {
  return updateWorksheet(workbook, sheetId, sheet => { sheet.validations = [...(sheet.validations ?? []).filter(item => item.id !== rule.id), { ...rule, range: normalizedRange(rule.range) }]; });
}

export interface SheetSearchOptions { query: string; matchCase?: boolean; entireCell?: boolean; formulas?: boolean; sheetId?: string }
export interface SheetSearchMatch { sheetId: string; address: string; text: string }
export function findWorkbook(workbook: SpreadsheetWorkbook, options: SheetSearchOptions): SheetSearchMatch[] {
  if (!options.query || options.query.length > 1000) return [];
  const query = options.matchCase ? options.query : options.query.toLowerCase(), matches: SheetSearchMatch[] = [];
  for (const sheet of workbook.sheets) {
    if (options.sheetId && sheet.id !== options.sheetId) continue;
    for (const [address, cell] of Object.entries(sheet.cells)) {
      const text = options.formulas ? cell.formula ?? String(cell.value ?? "") : String(cell.value ?? ""), haystack = options.matchCase ? text : text.toLowerCase();
      if (options.entireCell ? haystack === query : haystack.includes(query)) { matches.push({ sheetId: sheet.id, address, text }); if (matches.length >= SHEET_FEATURE_LIMITS.MAX_SEARCH_RESULTS) return matches; }
    }
  }
  return matches;
}
export function replaceWorkbook(workbook: SpreadsheetWorkbook, options: SheetSearchOptions, replacement: string): SpreadsheetWorkbook {
  const matches = findWorkbook(workbook, options), commands = new Map<string, Record<string, import("./model.js").SpreadsheetCell>>();
  for (const match of matches) {
    const sheet = workbook.sheets.find(item => item.id === match.sheetId)!, original = sheet.cells[match.address]!;
    const pattern = new RegExp(options.query.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"), options.matchCase ? "gu" : "giu"), result = options.entireCell ? replacement : match.text.replace(pattern, () => replacement);
    const cells = commands.get(sheet.id) ?? {};
    cells[match.address] = options.formulas && original.formula ? { ...original, formula: result, value: undefined } : { ...original, value: result, formula: undefined }; commands.set(sheet.id, cells);
  }
  return commands.size ? applyWorkbookCommands(workbook, [...commands].map(([sheetId, cells]) => ({ kind: "cells", sheetId, cells }))) : workbook;
}
export function selectionSummary(workbook: SpreadsheetWorkbook, sheetId: string, range: CellRange): { count: number; sum: number; average: number; min: number; max: number } {
  const evaluator = createWorkbookEvaluator(workbook), values = expandCellRange(range).map(address => evaluator.cell(sheetId, address).value).filter((value): value is number => typeof value === "number"), sum = values.reduce((total, value) => total + value, 0);
  return { count: values.length, sum, average: values.length ? sum / values.length : 0, min: values.reduce((result, value) => Math.min(result, value), values[0] ?? 0), max: values.reduce((result, value) => Math.max(result, value), values[0] ?? 0) };
}
