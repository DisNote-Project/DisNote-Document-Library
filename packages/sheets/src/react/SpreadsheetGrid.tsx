import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { formatCellAddress, parseCellAddress } from "../address.js";
import { conditionalStyle, type ConditionalStyle, type SheetFilter } from "../analytics.js";
import { matchesCriterion } from "../functions.js";
import { copyCellsPayload, copyRange, pasteCellsPayload, pasteRange } from "../clipboard.js";
import { cellFromInput, type WorkbookCommand } from "../commands.js";
import { SHEET_CLIPBOARD_MIME, SHEET_RUNTIME } from "../constants.js";
import { createWorkbookEvaluator } from "../formula.js";
import type { CellRange, SpreadsheetWorkbook } from "../model.js";
import type { SheetMessageKey } from "./messages.js";
import { dimensionLayout, mappedDimensionLayout } from "./layout.js";
import { inRange, protectedCell } from "../rules.js";
import { cellCss, formatCellValue } from "../presentation.js";
import { CellEditor } from "./CellEditor.js";

export const GRID_METRICS = { ROW_HEIGHT: 32, COLUMN_WIDTH: 128, HEADER_WIDTH: 56, VISIBLE_ROWS: 22, VISIBLE_COLUMNS: 12, OVERSCAN: 3 } as const;
export interface SpreadsheetGridProps { workbook: SpreadsheetWorkbook; sheetId: string; selection: CellRange; onSelect(range: CellRange): void; onCommand(command: WorkbookCommand): void; onCommands?(commands: WorkbookCommand[]): void; onInteraction?(active: boolean): void; readonly?: boolean; showFormulas?: boolean; messages: Record<SheetMessageKey, string>; filters?: readonly SheetFilter[]; rules?: readonly ConditionalStyle[]; onUndo(): void; onRedo(): void; onError(): void }
export function SpreadsheetGrid(props: SpreadsheetGridProps) {
  const sheet = props.workbook.sheets.find(item => item.id === props.sheetId)!;
  const [scroll, setScroll] = useState({ top: 0, left: 0 }), [editing, setEditing] = useState<string | null>(null), [input, setInput] = useState("");
  const dragging = useRef(false), root = useRef<HTMLDivElement>(null), anchor = parseCellAddress(props.selection.start), end = parseCellAddress(props.selection.end);
  const editingRef = useRef<string | null>(null), fillSource = useRef<CellRange | null>(null);
  const metrics = GRID_METRICS, height = metrics.ROW_HEIGHT, width = metrics.COLUMN_WIDTH;
  const evaluator = useMemo(() => createWorkbookEvaluator(props.workbook), [props.workbook]);
  const rowLayout = useMemo(() => {
    if (!props.filters?.length) return dimensionLayout(sheet.rowCount, height, sheet.rows);
    const candidates = [...new Set(Object.keys(sheet.cells).map(address => parseCellAddress(address).row))].sort((a, b) => a - b), passes = (row: number) => row === 1 || props.filters!.every(filter => matchesCriterion(evaluator.cell(sheet.id, formatCellAddress(row, filter.column)).value, filter.criterion));
    if (!props.filters.every(filter => matchesCriterion(null, filter.criterion))) return mappedDimensionLayout([...new Set([1, ...candidates.filter(passes)])].sort((a, b) => a - b), height, sheet.rows);
    const dimensions = new Map((sheet.rows ?? []).map(item => [item.index, item])); for (const row of candidates) if (!passes(row)) dimensions.set(row, { ...dimensions.get(row), index: row, hidden: true });
    return dimensionLayout(sheet.rowCount, height, [...dimensions.values()]);
  }, [sheet, evaluator, props.filters]), columnLayout = useMemo(() => dimensionLayout(sheet.columnCount, width, sheet.columns), [sheet.columnCount, sheet.columns]);
  const firstRow = Math.max(1, rowLayout.at(scroll.top) - metrics.OVERSCAN), firstColumn = Math.max(1, columnLayout.at(scroll.left) - metrics.OVERSCAN);
  const frozenRows = Math.min(sheet.frozenRows ?? 0, metrics.VISIBLE_ROWS - 1), frozenColumns = Math.min(sheet.frozenColumns ?? 0, metrics.VISIBLE_COLUMNS - 1);
  const rows = [...new Set([...rowLayout.window(1, frozenRows), ...rowLayout.window(firstRow, metrics.VISIBLE_ROWS + metrics.OVERSCAN * 2)])];
  const columns = [...new Set([...columnLayout.window(1, frozenColumns), ...columnLayout.window(firstColumn, metrics.VISIBLE_COLUMNS + metrics.OVERSCAN * 2)])];
  const startEditing = (address: string, value: string) => { if (protectedCell(sheet, address)) { props.onError(); return; } props.onInteraction?.(true); editingRef.current = address; setEditing(address); setInput(value); };
  const commit = () => { const address = editingRef.current; editingRef.current = null; if (address && !props.readonly) { const before = sheet.cells[address]; props.onCommand({ kind: "cells", sheetId: sheet.id, cells: { [address]: { ...before, ...cellFromInput(input), ...(input.startsWith("=") ? { value: undefined } : { formula: undefined }) } } }); } setEditing(null); props.onInteraction?.(false); };
  const select = (row: number, column: number, extend: boolean) => { const address = formatCellAddress(Math.min(sheet.rowCount, Math.max(1, row)), Math.min(sheet.columnCount, Math.max(1, column))); props.onSelect({ start: extend ? props.selection.start : address, end: address }); };
  const ensureVisible = (row: number, column: number) => {
    const element = root.current; if (!element) return;
    const top = rowLayout.offset(row) + height, left = columnLayout.offset(column) + metrics.HEADER_WIDTH;
    const frozenHeight = rowLayout.offset(frozenRows + 1), frozenWidth = columnLayout.offset(frozenColumns + 1);
    if (row > frozenRows) {
      if (top < element.scrollTop + height + frozenHeight) element.scrollTop = Math.max(0, top - height - frozenHeight);
      else if (top + rowLayout.size(row) > element.scrollTop + element.clientHeight) element.scrollTop = top + rowLayout.size(row) - element.clientHeight;
    }
    if (column > frozenColumns) {
      if (left < element.scrollLeft + metrics.HEADER_WIDTH + frozenWidth) element.scrollLeft = Math.max(0, left - metrics.HEADER_WIDTH - frozenWidth);
      else if (left + columnLayout.size(column) > element.scrollLeft + element.clientWidth) element.scrollLeft = left + columnLayout.size(column) - element.clientWidth;
    }
  };
  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (editing || event.nativeEvent.isComposing) return;
    const modifier = event.ctrlKey || event.metaKey;
    if (modifier && ["z", "y"].includes(event.key.toLowerCase())) { event.preventDefault(); if (!props.readonly) (event.key.toLowerCase() === "y" || event.shiftKey ? props.onRedo : props.onUndo)(); return; }
    const movement: Record<string, [number, number]> = { ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], Tab: [0, event.shiftKey ? -1 : 1], Enter: [event.shiftKey ? -1 : 1, 0], Home: [0, 1 - end.column], PageDown: [metrics.VISIBLE_ROWS - 2, 0], PageUp: [-metrics.VISIBLE_ROWS + 2, 0] };
    if (movement[event.key]) { event.preventDefault(); const [row, column] = movement[event.key]!; select(end.row + row, end.column + column, event.shiftKey && event.key !== "Tab" && event.key !== "Enter"); ensureVisible(end.row + row, end.column + column); }
    else if (!props.readonly && ["Delete", "Backspace"].includes(event.key)) { event.preventDefault(); props.onCommand({ kind: "clear", sheetId: sheet.id, range: props.selection }); }
    else if (!props.readonly && (event.key === "F2" || (!modifier && !event.altKey && event.key.length === 1))) { event.preventDefault(); const address = props.selection.start; startEditing(address, event.key === "F2" ? sheet.cells[address]?.formula ?? String(sheet.cells[address]?.value ?? "") : event.key); }
  };
  useEffect(() => { ensureVisible(end.row, end.column); }, [props.selection.end]);
  const cellPosition = (row: number, column: number): CSSProperties => ({ position: "absolute", top: (row <= frozenRows ? scroll.top : 0) + rowLayout.offset(row) + height, left: (column <= frozenColumns ? scroll.left : 0) + metrics.HEADER_WIDTH + columnLayout.offset(column), width: columnLayout.size(column), height: rowLayout.size(row), zIndex: row <= frozenRows || column <= frozenColumns ? 3 : 1 });
  return <div ref={root} className="dn-sheet-grid" role="grid" aria-label={props.messages.grid} aria-readonly={!!props.readonly} aria-rowcount={sheet.rowCount + 1} aria-colcount={sheet.columnCount + 1} aria-activedescendant={`dn-cell-${props.workbook.id}-${sheet.id}-${props.selection.end}`} tabIndex={0}
    onScroll={event => setScroll({ top: event.currentTarget.scrollTop, left: event.currentTarget.scrollLeft })} onKeyDown={event => { try { keyDown(event); } catch { props.onError(); } }} onPointerUp={() => { dragging.current = false; if (fillSource.current && !props.readonly) { props.onCommand({ kind: "fill", sheetId: sheet.id, source: fillSource.current, target: props.selection }); fillSource.current = null; } }} onPointerLeave={event => { if (!event.buttons) { dragging.current = false; fillSource.current = null; } }}
    onCopy={event => { if (editing) return; try { event.clipboardData.setData(SHEET_RUNTIME.MIME_TSV, copyRange(props.workbook, sheet.id, props.selection)); event.clipboardData.setData(SHEET_CLIPBOARD_MIME, copyCellsPayload(props.workbook, sheet.id, props.selection)); event.preventDefault(); } catch { props.onError(); } }}
    onCut={event => { if (editing || props.readonly) return; try { event.clipboardData.setData(SHEET_RUNTIME.MIME_TSV, copyRange(props.workbook, sheet.id, props.selection, true)); event.clipboardData.setData(SHEET_CLIPBOARD_MIME, copyCellsPayload(props.workbook, sheet.id, props.selection, true)); event.preventDefault(); } catch { props.onError(); } }}
    onPaste={event => { if (editing || props.readonly) return; event.preventDefault(); try { const payload = event.clipboardData.getData(SHEET_CLIPBOARD_MIME); if (!payload) props.onCommand(pasteRange(sheet.id, props.selection.start, event.clipboardData.getData(SHEET_RUNTIME.MIME_TSV))); else { const commands = pasteCellsPayload(props.workbook, sheet.id, props.selection.start, payload); if (props.onCommands) props.onCommands(commands); else props.onCommand(commands.at(-1)!); } } catch { props.onError(); } }}>
    <div style={{ position: "relative", height: rowLayout.total + height, width: metrics.HEADER_WIDTH + columnLayout.total }}>
      <div role="row" aria-rowindex={1}>{columns.map(column => <div role="columnheader" aria-colindex={column + 1} key={column} className="dn-sheet-heading" style={{ ...cellPosition(0, column), top: scroll.top, zIndex: 5 }}>{formatCellAddress(1, column).replace(/1$/u, "")}</div>)}</div>
      {rows.map(row => {
        const passes = row === 1 || (props.filters ?? []).every(filter => matchesCriterion(evaluator.cell(sheet.id, formatCellAddress(row, filter.column)).value, filter.criterion));
        if (!passes) return null;
        return <div role="row" aria-rowindex={row + 1} key={row}>
          <div role="rowheader" className="dn-sheet-heading" style={{ ...cellPosition(row, 0), left: scroll.left, width: metrics.HEADER_WIDTH, zIndex: 5 }}>{row}</div>
          {columns.map(column => {
            const address = formatCellAddress(row, column), cell = sheet.cells[address], result = evaluator.cell(sheet.id, address), selected = row >= Math.min(anchor.row, end.row) && row <= Math.max(anchor.row, end.row) && column >= Math.min(anchor.column, end.column) && column <= Math.max(anchor.column, end.column);
            const merged = sheet.mergedCells?.find(range => { const a = parseCellAddress(range.start), b = parseCellAddress(range.end); return row >= a.row && row <= b.row && column >= a.column && column <= b.column; });
            if (merged && address !== merged.start) return null;
            const style = { ...cell?.style, ...conditionalStyle(props.workbook, sheet.id, address, props.rules ?? []) }, last = merged ? parseCellAddress(merged.end) : { row, column };
            const display = props.showFormulas && cell?.formula ? cell.formula : formatCellValue(result.error ?? result.value, style.numberFormat, props.workbook.locale);
            return <div key={address} id={`dn-cell-${props.workbook.id}-${sheet.id}-${address}`} role="gridcell" aria-colindex={column + 1} aria-selected={selected} aria-label={`${address}: ${display}`} aria-colspan={last.column - column + 1} aria-rowspan={last.row - row + 1} title={cell?.note} className={`dn-sheet-cell${selected ? " dn-sheet-cell--selected" : ""}${result.error ? " dn-sheet-cell--error" : ""}`}
              aria-readonly={props.readonly || protectedCell(sheet, address)} style={{ ...cellPosition(row, column), ...cellCss(style), width: columnLayout.offset(last.column + 1) - columnLayout.offset(column), height: rowLayout.offset(last.row + 1) - rowLayout.offset(row) }}
              onPointerDown={event => { if (editing) return; event.preventDefault(); root.current?.focus({ preventScroll: true }); dragging.current = true; select(row, column, event.shiftKey); }} onPointerEnter={event => { if (dragging.current && event.buttons) select(row, column, true); }}
              onDoubleClick={() => { if (!props.readonly) startEditing(address, cell?.formula ?? String(cell?.value ?? "")); }}>
              {editing === address ? <CellEditor label={props.messages.formula} value={input} rule={sheet.validations?.find(rule => inRange(address, rule.range))} change={setInput} cancel={() => { editingRef.current = null; setEditing(null); props.onInteraction?.(false); root.current?.focus(); }} commit={direction => { commit(); if (direction) { root.current?.focus(); select(row + (direction === "row" ? 1 : 0), column + (direction === "column" ? 1 : 0), false); } }}/> : display}
              {!props.readonly && !editing && address === props.selection.end && <button
                type="button"
                aria-label={props.messages.fillDown}
                style={{ position: "absolute", right: 0, bottom: 0, width: 8, height: 8, padding: 0, border: 0, borderRadius: 0, background: "var(--dn-sheet-accent)" }}
                onPointerDown={event => { event.stopPropagation(); event.preventDefault(); fillSource.current = { ...props.selection }; dragging.current = true; }}
              />}
            </div>;
          })}
        </div>;
      })}
    </div>
  </div>;
}
