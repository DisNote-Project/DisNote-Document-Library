import { expandCellRange, parseCellAddress, formatCellAddress } from "./address.js";
import { SPREADSHEET_ERRORS } from "./constants.js";
import { evaluateCell } from "./formula.js";
import { matchesCriterion } from "./functions.js";
import type { CellRange, CellScalar, CellStyle, SpreadsheetWorkbook } from "./model.js";

export interface SheetFilter { column: number; criterion: CellScalar }
export interface ConditionalStyle { range: CellRange; criterion: CellScalar; style: CellStyle }
export interface PivotQuery { range: CellRange; rowColumn: number; valueColumn: number; aggregate: "sum" | "count" | "average" | "min" | "max"; header?: boolean }
export interface PivotGroup { label: string; value: number; count: number }

export function filterRows(workbook: SpreadsheetWorkbook, sheetId: string, rows: readonly number[], filters: readonly SheetFilter[]): number[] {
  return rows.filter(row => filters.every(filter => matchesCriterion(evaluateCell(workbook, sheetId, formatCellAddress(row, filter.column)).value, filter.criterion)));
}

export function pivotMatrix(workbook: SpreadsheetWorkbook, sheetId: string, query: PivotQuery & { columnColumn: number }): { columns: string[]; rows: { label: string; values: number[] }[] } {
  const addresses = expandCellRange(query.range), start = parseCellAddress(addresses[0]!), end = parseCellAddress(addresses.at(-1)!);
  if ([query.rowColumn, query.valueColumn, query.columnColumn].some(column => column < start.column || column > end.column)) throw new Error(SPREADSHEET_ERRORS.INVALID_ADDRESS);
  const buckets = new Map<string, Map<string, number[]>>(), columns: string[] = [];
  for (let row = start.row + (query.header ? 1 : 0); row <= end.row; row += 1) {
    const label = String(evaluateCell(workbook, sheetId, formatCellAddress(row, query.rowColumn)).value ?? ""), column = String(evaluateCell(workbook, sheetId, formatCellAddress(row, query.columnColumn)).value ?? ""), value = evaluateCell(workbook, sheetId, formatCellAddress(row, query.valueColumn)).value;
    if (!columns.includes(column)) columns.push(column);
    const group = buckets.get(label) ?? new Map<string, number[]>(), values = group.get(column) ?? []; if (typeof value === "number" || query.aggregate === "count") values.push(typeof value === "number" ? value : 0); group.set(column, values); buckets.set(label, group);
  }
  return { columns, rows: [...buckets].map(([label, group]) => ({ label, values: columns.map(column => { const values = group.get(column) ?? [], sum = values.reduce((a, b) => a + b, 0); return query.aggregate === "count" ? values.length : query.aggregate === "average" ? values.length ? sum / values.length : 0 : query.aggregate === "min" ? values.reduce((a, b) => Math.min(a, b), values[0] ?? 0) : query.aggregate === "max" ? values.reduce((a, b) => Math.max(a, b), values[0] ?? 0) : sum; }) })) };
}
export function conditionalStyle(workbook: SpreadsheetWorkbook, sheetId: string, address: string, rules: readonly ConditionalStyle[]): CellStyle {
  const position = parseCellAddress(address), style: CellStyle = {}, value = evaluateCell(workbook, sheetId, address).value;
  for (const rule of rules) { const start = parseCellAddress(rule.range.start), end = parseCellAddress(rule.range.end); if (position.row >= Math.min(start.row, end.row) && position.row <= Math.max(start.row, end.row) && position.column >= Math.min(start.column, end.column) && position.column <= Math.max(start.column, end.column) && matchesCriterion(value, rule.criterion)) Object.assign(style, rule.style); }
  return style;
}
export function pivotWorkbook(workbook: SpreadsheetWorkbook, sheetId: string, query: PivotQuery): PivotGroup[] {
  const addresses = expandCellRange(query.range), start = parseCellAddress(addresses[0]!), end = parseCellAddress(addresses.at(-1)!);
  if ([query.rowColumn, query.valueColumn].some(column => column < start.column || column > end.column)) throw new Error(SPREADSHEET_ERRORS.INVALID_ADDRESS);
  const groups = new Map<string, { count: number; numbers: number[] }>();
  for (let row = start.row + (query.header ? 1 : 0); row <= end.row; row += 1) {
    const key = evaluateCell(workbook, sheetId, formatCellAddress(row, query.rowColumn)), value = evaluateCell(workbook, sheetId, formatCellAddress(row, query.valueColumn));
    if (key.error || value.error) continue;
    const label = String(key.value ?? ""), group = groups.get(label) ?? { count: 0, numbers: [] }; group.count += 1;
    if (typeof value.value === "number") group.numbers.push(value.value); groups.set(label, group);
  }
  return [...groups].map(([label, group]) => { const total = group.numbers.reduce((sum, value) => sum + value, 0); return { label, count: group.count, value: query.aggregate === "count" ? group.count : query.aggregate === "average" ? (group.numbers.length ? total / group.numbers.length : 0) : query.aggregate === "min" ? group.numbers.reduce((a, b) => Math.min(a, b), group.numbers[0] ?? 0) : query.aggregate === "max" ? group.numbers.reduce((a, b) => Math.max(a, b), group.numbers[0] ?? 0) : total }; });
}
