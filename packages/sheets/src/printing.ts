import { expandCellRange, formatCellAddress, parseCellAddress } from "./address.js";
import { createWorkbookEvaluator } from "./formula.js";
import { cellCss, formatCellValue } from "./presentation.js";
import type { CellRange, SpreadsheetWorkbook } from "./model.js";
import { SPREADSHEET_ERRORS } from "./constants.js";
export function workbookPrintHtml(workbook: SpreadsheetWorkbook, sheetId: string, range?: CellRange): string {
  const sheet = workbook.sheets.find(item => item.id === sheetId); if (!sheet) throw new Error(SPREADSHEET_ERRORS.SHEET_NOT_FOUND);
  const coordinates = Object.keys(sheet.cells).map(parseCellAddress), endRow = coordinates.reduce((value, item) => Math.max(value, item.row), 1), endColumn = coordinates.reduce((value, item) => Math.max(value, item.column), 1);
  const addresses = expandCellRange(range ?? { start: "A1", end: formatCellAddress(endRow, endColumn) }), start = parseCellAddress(addresses[0]!), end = parseCellAddress(addresses.at(-1)!);
  const escape = (value: unknown) => String(value ?? "").replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;").replace(/"/gu, "&quot;").replace(/'/gu, "&#39;"), evaluator = createWorkbookEvaluator(workbook);
  const rows: string[] = [];
  for (let row = start.row; row <= end.row; row += 1) {
    if (sheet.rows?.some(item => item.index === row && item.hidden)) continue;
    const cells: string[] = [];
    for (let column = start.column; column <= end.column; column += 1) {
      if (sheet.columns?.some(item => item.index === column && item.hidden)) continue;
      const address = formatCellAddress(row, column), cell = sheet.cells[address], value = evaluator.cell(sheet.id, address), style = Object.entries(cellCss(cell?.style)).filter(([, value]) => value !== undefined).map(([name, value]) => `${name.replace(/[A-Z]/gu, letter => `-${letter.toLowerCase()}`)}:${typeof value === "number" && name === "fontSize" ? `${value}px` : value}`).join(";");
      cells.push(`<td style="${escape(style)}">${escape(formatCellValue(value.error ?? value.value, cell?.style?.numberFormat, workbook.locale))}</td>`);
    }
    rows.push(`<tr>${cells.join("")}</tr>`);
  }
  return `<!doctype html><html lang="${escape(workbook.locale)}"><head><meta charset="UTF-8"><title>${escape(workbook.title)}</title><style>body{font:12px system-ui;margin:20px}table{border-collapse:collapse;width:100%}td{border:1px solid #ccc;padding:6px;white-space:pre-wrap}h1{font-size:20px}@media print{@page{size:landscape}body{margin:0}tr{break-inside:avoid}}</style></head><body><h1>${escape(workbook.title)} · ${escape(sheet.name)}</h1><table>${rows.join("")}</table></body></html>`;
}
