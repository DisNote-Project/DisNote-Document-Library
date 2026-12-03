import { expandCellRange, formatCellAddress, parseCellAddress } from "./address.js";
import { cellFromInput, type WorkbookCommand } from "./commands.js";
import { SPREADSHEET_ERRORS, SPREADSHEET_LIMITS } from "./constants.js";
import { evaluateCell } from "./formula.js";
import { importCsv } from "./import-export.js";
import type { CellRange, SpreadsheetCell, SpreadsheetWorkbook } from "./model.js";
import { translateFormula } from "./references.js";

export function copyRange(workbook: SpreadsheetWorkbook, sheetId: string, range: CellRange, formulas = false): string {
  const addresses = expandCellRange(range), first = parseCellAddress(addresses[0]!), last = parseCellAddress(addresses.at(-1)!);
  const sheet = workbook.sheets.find(item => item.id === sheetId); if (!sheet) throw new Error(SPREADSHEET_ERRORS.SHEET_NOT_FOUND);
  return Array.from({ length: last.row - first.row + 1 }, (_, row) => Array.from({ length: last.column - first.column + 1 }, (_, column) => {
    const address = formatCellAddress(first.row + row, first.column + column), cell = sheet.cells[address];
    const result = evaluateCell(workbook, sheetId, address), text = String(formulas && cell?.formula ? cell.formula : result.error ?? result.value ?? "");
    return /[\t\r\n"]/u.test(text) ? `"${text.replace(/"/gu, '""')}"` : text;
  }).join("\t")).join("\r\n");
}

export function pasteRange(sheetId: string, start: string, text: string): WorkbookCommand {
  if (text.length > SPREADSHEET_LIMITS.MAX_XML_BYTES) throw new Error(SPREADSHEET_ERRORS.LIMIT_EXCEEDED);
  const origin = parseCellAddress(start), imported = importCsv(text.replace(/\r?\n$/u, ""), { id: "clipboard", title: "clipboard", delimiter: "\t", inferTypes: false });
  const cells: Record<string, SpreadsheetCell> = {}, sheet = imported.workbook.sheets[0]!;
  if (sheet.rowCount * sheet.columnCount > SPREADSHEET_LIMITS.MAX_FORMULA_RANGE_CELLS) throw new Error(SPREADSHEET_ERRORS.LIMIT_EXCEEDED);
  for (let row = 1; row <= sheet.rowCount; row += 1) for (let column = 1; column <= sheet.columnCount; column += 1) cells[formatCellAddress(origin.row + row - 1, origin.column + column - 1)] = cellFromInput(String(sheet.cells[formatCellAddress(row, column)]?.value ?? ""));
  return { kind: "cells", sheetId, cells };
}

export function copyCellsPayload(workbook: SpreadsheetWorkbook, sheetId: string, range: CellRange, cut = false): string {
  const sheet = workbook.sheets.find(item => item.id === sheetId); if (!sheet) throw new Error(SPREADSHEET_ERRORS.SHEET_NOT_FOUND);
  const addresses = expandCellRange(range), sourceRange = { start: addresses[0]!, end: addresses.at(-1)! };
  return JSON.stringify({ version: 1, workbookId: workbook.id, sheetId, range: sourceRange, cut, cells: Object.fromEntries(addresses.map(address => [address, sheet.cells[address] ?? null])) });
}
export function pasteCellsPayload(workbook: SpreadsheetWorkbook, sheetId: string, start: string, text: string): WorkbookCommand[] {
  if (text.length > SPREADSHEET_LIMITS.MAX_XML_BYTES) throw new Error(SPREADSHEET_ERRORS.LIMIT_EXCEEDED);
  const payload = JSON.parse(text); if (payload?.version !== 1 || !payload.cells || typeof payload.cells !== "object" || Array.isArray(payload.cells)) throw new Error(SPREADSHEET_ERRORS.INVALID_WORKBOOK);
  const addresses = expandCellRange(payload.range), origin = parseCellAddress(addresses[0]!), target = parseCellAddress(start), cells: Record<string, SpreadsheetCell | null> = {}, commands: WorkbookCommand[] = [];
  if (payload.cut && payload.workbookId === workbook.id) {
    const source = workbook.sheets.find(item => item.id === payload.sheetId); if (!source) throw new Error(SPREADSHEET_ERRORS.SHEET_NOT_FOUND);
    if (addresses.some(address => JSON.stringify(source.cells[address] ?? null) !== JSON.stringify(payload.cells[address] ?? null))) throw new Error(SPREADSHEET_ERRORS.REVISION_CONFLICT);
    return [{ kind: "relocate", sheetId, sourceSheetId: source.id, range: payload.range, start }];
  }
  for (const address of addresses) {
    const coordinate = parseCellAddress(address), cell = payload.cells[address] as SpreadsheetCell | null;
    if (cell !== null && (!cell || typeof cell !== "object" || Array.isArray(cell))) throw new Error(SPREADSHEET_ERRORS.INVALID_WORKBOOK);
    cells[formatCellAddress(target.row + coordinate.row - origin.row, target.column + coordinate.column - origin.column)] = cell ? { ...cell, ...(cell.formula ? { formula: payload.cut ? cell.formula : translateFormula(cell.formula, target.row - origin.row, target.column - origin.column), value: undefined } : {}) } : null;
  }
  return [...commands, { kind: "cells", sheetId, cells }];
}
