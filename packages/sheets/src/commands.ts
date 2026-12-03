import { expandCellRange, formatCellAddress, parseCellAddress, rangesOverlap } from "./address.js";
import { SPREADSHEET_ERRORS, SPREADSHEET_LIMITS } from "./constants.js";
import type { CellRange, CellStyle, SpreadsheetCell, SpreadsheetWorkbook, Worksheet } from "./model.js";
import { rewriteReferences, translateFormula } from "./references.js";
import { assertWorkbook } from "./validation.js";
import type { WorkbookMutationOptions } from "./workbook.js";
import { createWorkbookEvaluator } from "./formula.js";
import { assertDataValidation, protectedWorkbookChanged } from "./rules.js";

export type WorkbookCommand =
  | { kind: "cells"; sheetId: string; cells: Record<string, SpreadsheetCell | null> }
  | { kind: "style"; sheetId: string; range: CellRange; style: CellStyle }
  | { kind: "clear"; sheetId: string; range: CellRange }
  | { kind: "fill"; sheetId: string; source: CellRange; target: CellRange }
  | { kind: "merge"; sheetId: string; range: CellRange; remove?: boolean }
  | { kind: "freeze"; sheetId: string; rows: number; columns: number }
  | { kind: "dimension"; sheetId: string; axis: "row" | "column"; index: number; size: number; hidden?: boolean }
  | { kind: "structure"; sheetId: string; axis: "row" | "column"; index: number; count: number; remove?: boolean }
  | { kind: "sort"; sheetId: string; range: CellRange; column: number; direction: "asc" | "desc" }
  | { kind: "relocate"; sheetId: string; sourceSheetId: string; range: CellRange; start: string };

/** A batch is validated and committed as one immutable revision, including reference updates. */
export function applyWorkbookCommands(workbook: SpreadsheetWorkbook, commands: readonly WorkbookCommand[], options: WorkbookMutationOptions = {}): SpreadsheetWorkbook {
  if (!commands.length || commands.length > 1000) throw new Error(SPREADSHEET_ERRORS.LIMIT_EXCEEDED);
  const draft = structuredClone(assertWorkbook(workbook));
  for (const command of commands) {
    const sheet = draft.sheets.find(candidate => candidate.id === command.sheetId);
    if (!sheet) throw new Error(SPREADSHEET_ERRORS.SHEET_NOT_FOUND);
    if (command.kind === "cells") {
      if (Object.keys(command.cells).length > SPREADSHEET_LIMITS.MAX_FORMULA_RANGE_CELLS) throw new Error(SPREADSHEET_ERRORS.LIMIT_EXCEEDED);
      for (const [address, cell] of Object.entries(command.cells)) {
        const coordinate = parseCellAddress(address), key = formatCellAddress(coordinate.row, coordinate.column);
        sheet.rowCount = Math.max(sheet.rowCount, coordinate.row); sheet.columnCount = Math.max(sheet.columnCount, coordinate.column);
        if (cell === null) delete sheet.cells[key]; else sheet.cells[key] = structuredClone(cell);
      }
    } else if (command.kind === "clear" || command.kind === "style") {
      for (const address of expandCellRange(command.range)) {
        if (command.kind === "clear") { const cell = sheet.cells[address]; if (cell?.style || cell?.note !== undefined) sheet.cells[address] = { ...(cell.style ? { style: cell.style } : {}), ...(cell.note !== undefined ? { note: cell.note } : {}) }; else delete sheet.cells[address]; }
        else sheet.cells[address] = { ...sheet.cells[address], style: { ...sheet.cells[address]?.style, ...command.style } };
      }
    } else if (command.kind === "fill") fill(sheet, command.source, command.target);
    else if (command.kind === "relocate") relocate(draft, sheet, command);
    else if (command.kind === "structure") structure(draft, sheet, command);
    else if (command.kind === "sort") sort(draft, sheet, command);
    else if (command.kind === "merge") {
      const addresses = expandCellRange(command.range), range = { start: addresses[0]!, end: addresses.at(-1)! };
      sheet.mergedCells = (sheet.mergedCells ?? []).filter(existing => !command.remove || !rangesOverlap(existing, range));
      if (!command.remove) sheet.mergedCells.push(range);
    } else if (command.kind === "freeze") { sheet.frozenRows = command.rows; sheet.frozenColumns = command.columns; }
    else {
      const key = command.axis === "row" ? "rows" : "columns";
      sheet[key] = [...(sheet[key] ?? []).filter(item => item.index !== command.index), { index: command.index, size: command.size, hidden: command.hidden ?? false }];
    }
  }
  draft.revision += 1; draft.metadata.updatedAt = options.now ?? new Date().toISOString();
  if (protectedWorkbookChanged(workbook, draft)) throw new Error(SPREADSHEET_ERRORS.PROTECTED);
  if (options.actor) draft.metadata.updatedBy = options.actor;
  assertWorkbook(draft); assertDataValidation(draft); return draft;
}

function relocate(workbook: SpreadsheetWorkbook, target: Worksheet, command: Extract<WorkbookCommand, { kind: "relocate" }>): void {
  const source = workbook.sheets.find(sheet => sheet.id === command.sourceSheetId); if (!source) throw new Error(SPREADSHEET_ERRORS.SHEET_NOT_FOUND);
  const addresses = expandCellRange(command.range), first = parseCellAddress(addresses[0]!), last = parseCellAddress(addresses.at(-1)!), destination = parseCellAddress(command.start), rows = destination.row - first.row, columns = destination.column - first.column;
  const moved = new Map(addresses.map(address => [address, source.cells[address]])), movedFormula = new Set<string>();
  for (const address of addresses) delete source.cells[address];
  for (const [address, cell] of moved) { const old = parseCellAddress(address), next = formatCellAddress(old.row + rows, old.column + columns); if (cell) { target.cells[next] = cell; if (cell.formula) movedFormula.add(next); } else delete target.cells[next]; }
  target.rowCount = Math.max(target.rowCount, last.row + rows); target.columnCount = Math.max(target.columnCount, last.column + columns);
  const inside = (row: number, column: number) => row >= first.row && row <= last.row && column >= first.column && column <= last.column;
  for (const sheet of workbook.sheets) for (const [address, cell] of Object.entries(sheet.cells)) if (cell.formula) {
    const movedCell = sheet.id === target.id && movedFormula.has(address), originalSheet = movedCell ? source : sheet;
    cell.formula = rewriteReferences(cell.formula, reference => {
      const refersToSource = reference.sheet ? reference.sheet.toLowerCase() === source.name.toLowerCase() : originalSheet.id === source.id;
      if (refersToSource && inside(reference.row, reference.column)) return { row: reference.row + rows, column: reference.column + columns, sheet: target.name };
      return { row: reference.row, column: reference.column, ...(movedCell && source.id !== target.id && !reference.sheet ? { sheet: source.name } : {}) };
    }); delete cell.value;
  }
  for (const named of workbook.namedRanges ?? []) if (named.sheetId === source.id) {
    const start = parseCellAddress(named.range.start), end = parseCellAddress(named.range.end);
    if (inside(start.row, start.column) && inside(end.row, end.column)) { named.sheetId = target.id; named.range = { start: formatCellAddress(start.row + rows, start.column + columns), end: formatCellAddress(end.row + rows, end.column + columns) }; }
  }
}

function fill(sheet: Worksheet, source: CellRange, target: CellRange): void {
  const original = structuredClone(sheet.cells), sources = expandCellRange(source), targets = expandCellRange(target);
  const first = parseCellAddress(sources[0]!), last = parseCellAddress(sources.at(-1)!);
  const vertical = first.column === last.column && last.row > first.row, horizontal = first.row === last.row && last.column > first.column;
  const series = sources.map(address => original[address]);
  const values = series.map(cell => cell?.value), step = typeof values[0] === "number" && typeof values[1] === "number" ? values[1] - values[0] : undefined;
  const sequential = (vertical || horizontal) && step !== undefined && series.every((cell, index) => !cell?.formula && typeof cell?.value === "number" && cell.value === Number(values[0]) + index * step);
  for (const address of targets) {
    const destination = parseCellAddress(address);
    const row = first.row + ((destination.row - first.row) % (last.row - first.row + 1) + last.row - first.row + 1) % (last.row - first.row + 1);
    const column = first.column + ((destination.column - first.column) % (last.column - first.column + 1) + last.column - first.column + 1) % (last.column - first.column + 1);
    const cell = original[formatCellAddress(row, column)];
    if (!cell) delete sheet.cells[address];
    else sheet.cells[address] = { ...cell, ...(cell.formula ? { formula: translateFormula(cell.formula, destination.row - row, destination.column - column), value: undefined } : sequential ? { value: Number(values[0]) + (vertical ? destination.row - first.row : destination.column - first.column) * step! } : {}) };
    sheet.rowCount = Math.max(sheet.rowCount, destination.row); sheet.columnCount = Math.max(sheet.columnCount, destination.column);
  }
}

function structure(workbook: SpreadsheetWorkbook, sheet: Worksheet, command: Extract<WorkbookCommand, { kind: "structure" }>): void {
  const { axis, index, count, remove } = command, dimension = axis === "row" ? "rowCount" : "columnCount";
  if (!Number.isInteger(index) || !Number.isInteger(count) || index < 1 || count < 1 || index > sheet[dimension] + (remove ? 0 : 1) || (remove && index + count - 1 > sheet[dimension])) throw new Error(SPREADSHEET_ERRORS.INVALID_SHEET);
  const shift = (value: number): number | null => remove && value >= index && value < index + count ? null : value >= index ? value + (remove ? -count : count) : value;
  const move = (address: string): string | null => { const position = parseCellAddress(address), next = shift(position[axis]); return next === null ? null : formatCellAddress(axis === "row" ? next : position.row, axis === "column" ? next : position.column); };
  sheet.cells = Object.fromEntries(Object.entries(sheet.cells).flatMap(([address, cell]) => { const next = move(address); return next ? [[next, cell]] : []; }));
  sheet[dimension] += remove ? -count : count;
  const dimensions = axis === "row" ? "rows" : "columns";
  sheet[dimensions] = (sheet[dimensions] ?? []).flatMap(item => { const next = shift(item.index); return next === null ? [] : [{ ...item, index: next }]; });
  sheet.mergedCells = (sheet.mergedCells ?? []).flatMap(range => { const start = move(range.start), end = move(range.end); return start && end ? [{ start, end }] : []; });
  sheet.conditionalFormats = (sheet.conditionalFormats ?? []).flatMap(rule => { const start = move(rule.range.start), end = move(rule.range.end); return start && end ? [{ ...rule, range: { start, end } }] : []; });
  sheet.validations = (sheet.validations ?? []).flatMap(rule => { const start = move(rule.range.start), end = move(rule.range.end); return start && end ? [{ ...rule, range: { start, end } }] : []; });
  sheet.analyses = (sheet.analyses ?? []).flatMap(item => { const start = move(item.range.start), end = move(item.range.end); if (!start || !end) return []; const rowColumn = axis === "column" ? shift(item.rowColumn) : item.rowColumn, valueColumn = axis === "column" ? shift(item.valueColumn) : item.valueColumn, columnColumn = axis === "column" && item.columnColumn !== undefined ? shift(item.columnColumn) : item.columnColumn; return rowColumn === null || valueColumn === null || columnColumn === null ? [] : [{ ...item, range: { start, end }, rowColumn, valueColumn, columnColumn }]; });
  workbook.namedRanges = (workbook.namedRanges ?? []).flatMap(item => { if (item.sheetId !== sheet.id) return [item]; const start = move(item.range.start), end = move(item.range.end); return start && end ? [{ ...item, range: { start, end } }] : []; });
  const frozen = axis === "row" ? "frozenRows" : "frozenColumns";
  if (sheet[frozen]) sheet[frozen] = Math.max(0, shift(sheet[frozen]!) ?? index - 1);
  for (const current of workbook.sheets) for (const cell of Object.values(current.cells)) if (cell.formula) {
    cell.formula = rewriteReferences(cell.formula, reference => {
      const applies = reference.sheet ? reference.sheet.toLowerCase() === sheet.name.toLowerCase() : current.id === sheet.id;
      const next = applies ? shift(reference[axis]) : reference[axis];
      return next === null ? null : { row: axis === "row" ? next : reference.row, column: axis === "column" ? next : reference.column };
    });
    delete cell.value;
  }
}

function sort(workbook: SpreadsheetWorkbook, sheet: Worksheet, command: Extract<WorkbookCommand, { kind: "sort" }>): void {
  const addresses = expandCellRange(command.range), start = parseCellAddress(addresses[0]!), end = parseCellAddress(addresses.at(-1)!);
  if (command.column < start.column || command.column > end.column || sheet.mergedCells?.some(range => rangesOverlap(range, command.range))) throw new Error(SPREADSHEET_ERRORS.INVALID_SHEET);
  const before = structuredClone(sheet.cells), rows = Array.from({ length: end.row - start.row + 1 }, (_, offset) => start.row + offset);
  const evaluator = createWorkbookEvaluator(workbook), values = new Map(rows.map(row => [row, evaluator.cell(sheet.id, formatCellAddress(row, command.column)).value ?? ""]));
  rows.sort((a, b) => { const left = values.get(a)!, right = values.get(b)!; const value = typeof left === "number" && typeof right === "number" ? left - right : String(left).localeCompare(String(right)); return command.direction === "asc" ? value : -value; });
  rows.forEach((row, offset) => { for (let column = start.column; column <= end.column; column += 1) { const address = formatCellAddress(start.row + offset, column), cell = before[formatCellAddress(row, column)]; if (cell) sheet.cells[address] = { ...cell, ...(cell.formula ? { formula: translateFormula(cell.formula, start.row + offset - row, 0), value: undefined } : {}) }; else delete sheet.cells[address]; } });
}

export function cellFromInput(input: string): SpreadsheetCell {
  if (input.startsWith("'")) return { value: input.slice(1) };
  if (input.startsWith("=")) return { formula: input };
  if (input === "") return { value: null };
  if (/^(true|false)$/iu.test(input)) return { value: input.toLowerCase() === "true" };
  return { value: /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:e[+-]?[0-9]+)?$/iu.test(input) && Number.isFinite(Number(input)) ? Number(input) : input };
}
