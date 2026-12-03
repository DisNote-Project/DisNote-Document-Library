import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { expandCellRange, parseCellAddress } from "../address.js";
import { cellFromInput, type WorkbookCommand } from "../commands.js";
import { SHEET_RUNTIME, SHEET_THEME_DEFAULTS, SPREADSHEET_LIMITS } from "../constants.js";
import { exportCsv, exportXlsx, importCsv, importXlsx } from "../import-export.js";
import type { CellRange, CellStyle, SpreadsheetWorkbook } from "../model.js";
import type { WorkbookTransport, WorkbookDraftStore, WorkbookSessionStatus } from "../session.js";
import { addSheet, createWorksheet, removeSheet, renameSheet, setActiveSheet } from "../workbook.js";
import { AnalysisPanel } from "./AnalysisPanel.js";
import { SpreadsheetGrid } from "./SpreadsheetGrid.js";
import { sheetMessages, type SheetMessageKey } from "./messages.js";
import { useWorkbook } from "./useWorkbook.js";
import { WorkbookTools } from "./WorkbookTools.js";
import { saveSheetAnalysis, updateWorksheet } from "../workbench.js";
import { workbookPrintHtml } from "../printing.js";

export interface SpreadsheetEditorProps { initialWorkbook: SpreadsheetWorkbook; transport?: WorkbookTransport; draftStore?: WorkbookDraftStore; onChange?(workbook: SpreadsheetWorkbook): void; onStatusChange?(status: WorkbookSessionStatus): void; readonly?: boolean; canManageProtection?: boolean; locale?: string; messages?: Partial<Record<SheetMessageKey, string>>; className?: string }

/** Independent React grid. Use a new key to replace the initial workbook; inject transport for persistence. */
export function SpreadsheetEditor(props: SpreadsheetEditorProps) {
  const controller = useWorkbook(props.initialWorkbook, props.readonly ? undefined : props.transport, props.onChange, props.readonly ? undefined : props.draftStore), { state } = controller, workbook = state.workbook;
  const sheet = workbook.sheets.find(item => item.id === workbook.activeSheetId)!, m = sheetMessages(props.locale ?? workbook.locale, props.messages);
  useEffect(() => { props.onStatusChange?.(state.status); }, [state.status, props.onStatusChange]);
  const [selection, setSelection] = useState<CellRange>({ start: "A1", end: "A1" }), [formula, setFormula] = useState(""), [name, setName] = useState(sheet.name), [failure, setFailure] = useState(false), [diagnostics, setDiagnostics] = useState<string[]>([]);
  const [filter, setFilter] = useState(""), [appliedFilter, setAppliedFilter] = useState<{ column: number; criterion: string }[]>([]), [criterion, setCriterion] = useState(">0"), [note, setNote] = useState("");
  const [analysis, setAnalysis] = useState<"chart" | "pivot" | null>(null);
  const [history, setHistory] = useState<SpreadsheetWorkbook[]>([]);
  const formulaDirty = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const pendingSelection = useRef<CellRange | null>(null), [showFormulas, setShowFormulas] = useState(false), [zoom, setZoom] = useState(100), [failureMessage, setFailureMessage] = useState("");
  useEffect(() => { setSelection(pendingSelection.current ?? { start: "A1", end: "A1" }); pendingSelection.current = null; setName(sheet.name); setAppliedFilter([]); setAnalysis(null); }, [sheet.id]);
  const selectedCell = sheet.cells[selection.start];
  useEffect(() => { formulaDirty.current = false; setFormula(selectedCell?.formula ?? String(selectedCell?.value ?? "")); setNote(selectedCell?.note ?? ""); }, [selection.start]);
  useEffect(() => { if (!formulaDirty.current) setFormula(selectedCell?.formula ?? String(selectedCell?.value ?? "")); }, [selectedCell]);
  const run = (operation: () => void) => { if (props.readonly) return; try { operation(); setFailure(false); } catch (error) { setFailure(true); const code = error instanceof Error ? error.message : ""; setFailureMessage(code === "spreadsheet-data-validation" ? m.validationError : code === "spreadsheet-protected-range" ? m.protectedError : m.fieldError); } };
  const navigate = (sheetId: string, range: CellRange) => { if (sheetId === sheet.id) setSelection(range); else { pendingSelection.current = range; controller.session.edit(setActiveSheet(workbook, sheetId)); } };
  const command = (value: WorkbookCommand) => run(() => controller.command(value));
  const style = (value: CellStyle) => command({ kind: "style", sheetId: sheet.id, range: selection, style: value });
  const normalized = () => { const addresses = expandCellRange(selection); return { start: addresses[0]!, end: addresses.at(-1)! }; };
  const commit = () => { if (!formulaDirty.current || props.readonly) return; formulaDirty.current = false; command({ kind: "cells", sheetId: sheet.id, cells: { [selection.start]: { ...selectedCell, ...cellFromInput(formula), ...(formula.startsWith("=") ? { value: undefined } : { formula: undefined }) } } }); controller.session.setInteracting(false); };
  const setConditional = (clear: boolean) => run(() => controller.update({ ...workbook, revision: workbook.revision + 1, sheets: workbook.sheets.map(item => item.id === sheet.id ? { ...item, conditionalFormats: clear ? [] : [...(item.conditionalFormats ?? []), { range: normalized(), criterion, style: { fillColor: SHEET_THEME_DEFAULTS.CONDITIONAL_FILL } }] } : item) }));
  const download = (bytes: BlobPart, type: string, extension: string) => { const url = URL.createObjectURL(new Blob([bytes], { type })); const anchor = document.createElement("a"); anchor.href = url; anchor.download = `${workbook.title.replace(/[\\/:*?"<>|]/gu, "_")}.${extension}`; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); };
  const importFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]; event.target.value = ""; if (!file || props.readonly) return;
    try {
      if (file.size > SPREADSHEET_LIMITS.MAX_ARCHIVE_BYTES) throw new Error();
      const result = file.name.toLowerCase().endsWith(".xlsx") ? importXlsx(new Uint8Array(await file.arrayBuffer())) : importCsv(await file.text(), { id: workbook.id, title: workbook.title, locale: workbook.locale });
      run(() => controller.update({ ...result.workbook, id: workbook.id, revision: workbook.revision + 1, metadata: { ...result.workbook.metadata, createdAt: workbook.metadata.createdAt } }));
      setSelection({ start: "A1", end: "A1" }); setDiagnostics(result.diagnostics.map(item => item.code));
    } catch { setFailure(true); }
  };
  const buttons: { label: SheetMessageKey; action(): void; disabled?: boolean }[] = [
    { label: "undo", action: controller.undo, disabled: !controller.canUndo }, { label: "redo", action: controller.redo, disabled: !controller.canRedo },
    { label: "bold", action: () => style({ bold: !selectedCell?.style?.bold }) }, { label: "italic", action: () => style({ italic: !selectedCell?.style?.italic }) }, { label: "wrap", action: () => style({ wrap: !selectedCell?.style?.wrap }) },
    { label: "fillDown", action: () => { const range = normalized(), first = parseCellAddress(range.start), last = parseCellAddress(range.end); controller.command({ kind: "fill", sheetId: sheet.id, source: { start: range.start, end: range.end.replace(/[0-9]+$/u, String(first.row)) }, target: { start: range.start, end: `${range.end.replace(/[0-9]+$/u, "")}${last.row}` } }); } },
    { label: "fillRight", action: () => { const range = normalized(); controller.command({ kind: "fill", sheetId: sheet.id, source: { start: range.start, end: `${range.start.replace(/[0-9]+$/u, "")}${parseCellAddress(range.end).row}` }, target: range }); } },
    { label: "sortAscending", action: () => controller.command({ kind: "sort", sheetId: sheet.id, range: selection, column: parseCellAddress(selection.start).column, direction: "asc" }) },
    { label: "sortDescending", action: () => controller.command({ kind: "sort", sheetId: sheet.id, range: selection, column: parseCellAddress(selection.start).column, direction: "desc" }) },
  ];
  return <section className={`dn-sheets ${props.className ?? ""}`} aria-label={m.workbook}>
    <header className="dn-sheet-header"><strong>{workbook.title}</strong><span role="status">{props.readonly ? m.readonly : !props.transport ? m.changesLocal : m[state.status]}</span>
      {props.transport && !props.readonly && <button type="button" disabled={state.status === "saving" || state.status === "conflict"} onClick={() => void controller.session.save()}>{state.status === "error" ? m.retry : m.save}</button>}
    </header>
    {state.status === "conflict" && <div role="alert">{m.conflict}<code>{state.conflicts.join(", ")}</code><button type="button" onClick={() => void controller.session.discard().catch(() => setFailure(true))}>{m.discard}</button>{!props.readonly && <button type="button" onClick={() => void controller.session.keepDraft().catch(() => setFailure(true))}>{m.keepDraft}</button>}</div>}
    {(failure || state.status === "error") && <p role="alert">{failure ? failureMessage || m.error : m.error}</p>}
    <fieldset disabled={props.readonly} className="dn-sheet-toolbar">{buttons.map(button => <button key={button.label} type="button" disabled={button.disabled} onClick={() => run(button.action)}>{m[button.label]}</button>)}
      <label>{m.textColor}<input type="color" value={selectedCell?.style?.textColor ?? SHEET_THEME_DEFAULTS.TEXT} onChange={event => style({ textColor: event.target.value })}/></label>
      <label>{m.fillColor}<input type="color" value={selectedCell?.style?.fillColor ?? SHEET_THEME_DEFAULTS.FILL} onChange={event => style({ fillColor: event.target.value })}/></label>
      <label>{m.numberFormat}<select value={selectedCell?.style?.numberFormat ?? "General"} onChange={event => style({ numberFormat: event.target.value })}><option value="General">{m.general}</option><option value="0.00">{m.number}</option><option value="0.00%">{m.percent}</option><option value="#,##0.00">{m.currency}</option></select></label>
      <button type="button" onClick={() => style({ underline: !selectedCell?.style?.underline })}>{m.underline}</button><button type="button" onClick={() => style({ border: { style: "thin", color: SHEET_THEME_DEFAULTS.TEXT } })}>{m.border}</button>
      <label>{m.fontSize}<input type="number" min={6} max={96} value={selectedCell?.style?.fontSize ?? 14} onChange={event => style({ fontSize: Number(event.target.value) })}/></label>
      <label>{m.fontFamily}<select value={selectedCell?.style?.fontFamily ?? "system-ui"} onChange={event => style({ fontFamily: event.target.value })}>{["system-ui", "Arial", "Georgia", "Courier New"].map(font => <option key={font} value={font}>{font}</option>)}</select></label>
      <label>{m.align}<select value={selectedCell?.style?.horizontalAlign ?? "left"} onChange={event => style({ horizontalAlign: event.target.value as CellStyle["horizontalAlign"] })}>{(["left", "center", "right"] as const).map(value => <option key={value} value={value}>{m[value]}</option>)}</select></label>
      <label>{m.verticalAlign}<select value={selectedCell?.style?.verticalAlign ?? "bottom"} onChange={event => style({ verticalAlign: event.target.value as CellStyle["verticalAlign"] })}>{(["top", "middle", "bottom"] as const).map(value => <option key={value} value={value}>{m[value]}</option>)}</select></label>
      <button type="button" onClick={() => run(() => controller.command({ kind: "cells", sheetId: sheet.id, cells: Object.fromEntries(expandCellRange(selection).map(address => [address, { ...sheet.cells[address], style: undefined }])) }))}>{m.clearStyle}</button>
    </fieldset>
    <div className="dn-sheet-formula"><label>{m.address}<input key={`${sheet.id}-${selection.end}`} defaultValue={selection.end} onKeyDown={event => { if (event.key === "Enter") { try { const parts = event.currentTarget.value.toUpperCase().split(":"), start = parts[0]!, end = parts[1] ?? start; parseCellAddress(start); parseCellAddress(end); setSelection({ start, end }); } catch { setFailure(true); } } }}/></label>
      <label>{m.formula}<input readOnly={props.readonly} value={formula} onChange={event => { formulaDirty.current = true; controller.session.setInteracting(true); setFormula(event.target.value); }} onBlur={() => { if (formulaDirty.current) commit(); }} onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) commit(); }}/></label><button type="button" disabled={props.readonly} onClick={commit}>{m.apply}</button></div>
    <div className="dn-sheet-view-controls"><label><input type="checkbox" checked={showFormulas} onChange={event => setShowFormulas(event.target.checked)}/>{m.showFormulas}</label><label>{m.zoom}<select value={zoom} onChange={event => setZoom(Number(event.target.value))}>{[75, 90, 100, 110, 125, 150].map(value => <option key={value} value={value}>{value}%</option>)}</select></label><button type="button" onClick={() => { try { const content = workbookPrintHtml(workbook, sheet.id), target = window.open("", "_blank"); if (!target) throw new Error(); target.opener = null; target.document.write(content); target.document.close(); target.focus(); setTimeout(() => target.print(), 100); } catch { setFailure(true); } }}>{m.print}</button></div>
    <div style={{ zoom: zoom / 100 }}><SpreadsheetGrid key={sheet.id} workbook={workbook} sheetId={sheet.id} selection={selection} onSelect={setSelection} onCommand={command} onCommands={commands => run(() => controller.command(...commands))} onInteraction={active => controller.session.setInteracting(active)} readonly={props.readonly} showFormulas={showFormulas} messages={m} filters={appliedFilter} rules={sheet.conditionalFormats} onUndo={() => run(controller.undo)} onRedo={() => run(controller.redo)} onError={() => { setFailure(true); setFailureMessage(m.protectedError); }}/></div>
    <nav className="dn-sheet-tabs" aria-label={m.sheet}>{workbook.sheets.filter(item => !item.hidden).map(item => <button key={item.id} type="button" aria-pressed={item.id === sheet.id} onClick={() => { if (props.readonly) { /* Switching sheets is a local viewing operation. */ controller.session.edit(setActiveSheet(workbook, item.id)); } else run(() => controller.update(setActiveSheet(workbook, item.id))); }}>{item.name}</button>)}<button type="button" disabled={props.readonly} onClick={() => run(() => { let index = workbook.sheets.length + 1; while (workbook.sheets.some(item => item.name === `${m.sheet} ${index}`)) index += 1; const next = createWorksheet({ id: crypto.randomUUID(), name: `${m.sheet} ${index}` }); controller.update(setActiveSheet(addSheet(workbook, next), next.id)); })}>{m.addSheet}</button></nav>
    <div className="dn-sheet-tools">
      <details><summary>{m.sheet}</summary><fieldset disabled={props.readonly}>
        <label>{m.sheetName}<input value={name} maxLength={31} onChange={event => setName(event.target.value)}/></label><button type="button" onClick={() => run(() => controller.update(renameSheet(workbook, sheet.id, name)))}>{m.rename}</button><button type="button" disabled={workbook.sheets.length <= 1} onClick={() => run(() => controller.update(removeSheet(workbook, sheet.id)))}>{m.removeSheet}</button>
        {(["row", "column"] as const).flatMap(axis => [false, true].map(remove => <button type="button" key={`${axis}-${remove}`} onClick={() => run(() => controller.command({ kind: "structure", sheetId: sheet.id, axis, index: parseCellAddress(selection.start)[axis], count: 1, remove }))}>{m[axis === "row" ? remove ? "deleteRow" : "insertRow" : remove ? "deleteColumn" : "insertColumn"]}</button>))}
        <button type="button" onClick={() => command({ kind: "freeze", sheetId: sheet.id, rows: parseCellAddress(selection.start).row - 1, columns: parseCellAddress(selection.start).column - 1 })}>{m.freeze}</button><button type="button" onClick={() => command({ kind: "freeze", sheetId: sheet.id, rows: 0, columns: 0 })}>{m.unfreeze}</button>
        <button type="button" onClick={() => command({ kind: "merge", sheetId: sheet.id, range: selection })}>{m.merge}</button><button type="button" onClick={() => command({ kind: "merge", sheetId: sheet.id, range: selection, remove: true })}>{m.unmerge}</button>
        <label>{m.width}<input type="number" min={1} max={2000} defaultValue={128} onBlur={event => command({ kind: "dimension", sheetId: sheet.id, axis: "column", index: parseCellAddress(selection.start).column, size: Number(event.target.value) })}/></label>
        <label>{m.height}<input type="number" min={1} max={2000} defaultValue={32} onBlur={event => command({ kind: "dimension", sheetId: sheet.id, axis: "row", index: parseCellAddress(selection.start).row, size: Number(event.target.value) })}/></label>
        <label>{m.note}<input value={note} onChange={event => setNote(event.target.value)}/></label><button type="button" onClick={() => command({ kind: "cells", sheetId: sheet.id, cells: { [selection.start]: { ...selectedCell, note } } })}>{m.addNote}</button>
      </fieldset></details>
      <details><summary>{m.filter}</summary><label>{m.criterion}<input value={filter} onChange={event => setFilter(event.target.value)}/></label><button type="button" onClick={() => setAppliedFilter([{ column: parseCellAddress(selection.start).column, criterion: filter }])}>{m.apply}</button><button type="button" onClick={() => setAppliedFilter([])}>{m.clearFilter}</button></details>
      <details><summary>{m.conditional}</summary><fieldset disabled={props.readonly}><label>{m.criterion}<input value={criterion} onChange={event => setCriterion(event.target.value)}/></label><button type="button" onClick={() => setConditional(false)}>{m.apply}</button><button type="button" onClick={() => setConditional(true)}>{m.clear}</button></fieldset></details>
      <button type="button" onClick={() => setAnalysis(analysis === "chart" ? null : "chart")}>{m.chart}</button><button type="button" onClick={() => setAnalysis(analysis === "pivot" ? null : "pivot")}>{m.pivot}</button>
      {props.transport?.history && <details onToggle={event => { if (event.currentTarget.open) void props.transport!.history!().then(setHistory, () => setFailure(true)); }}><summary>{m.history}</summary><ol>{history.slice().reverse().map(version => <li key={version.revision}>{m.revision} {version.revision} · {version.metadata.updatedAt}{props.transport?.restore && !props.readonly && <button type="button" disabled={state.status !== "saved" || version.revision === workbook.revision} onClick={() => void controller.session.restore(version.revision)}>{m.restore}</button>}</li>)}</ol></details>}
      <button type="button" disabled={props.readonly} onClick={() => fileInput.current?.click()}>{m.importFile}</button><input ref={fileInput} hidden type="file" aria-label={m.importFile} accept=".csv,.xlsx" disabled={props.readonly} onChange={event => void importFile(event)}/>
      <button type="button" onClick={() => { try { download(exportCsv(workbook, sheet.id, { formulas: "cached-value" }), SHEET_RUNTIME.MIME_CSV, "csv"); } catch { setFailure(true); } }}>{m.exportCsv}</button>
      <button type="button" onClick={() => { try { const result = exportXlsx(workbook); setDiagnostics(result.diagnostics.map(item => item.code)); download(result.bytes as BlobPart, SHEET_RUNTIME.MIME_XLSX, "xlsx"); } catch { setFailure(true); } }}>{m.exportXlsx}</button>
    </div>
    {diagnostics.length > 0 && <details open><summary>{m.diagnostics}</summary><ul>{[...new Set(diagnostics)].map(item => <li key={item}>{item}</li>)}</ul></details>}
    <WorkbookTools workbook={workbook} selection={selection} messages={m} readonly={props.readonly} canManageProtection={props.canManageProtection} update={controller.update} navigate={navigate} run={run}/>
    {analysis && <AnalysisPanel key={`${sheet.id}-${analysis}`} workbook={workbook} range={selection} messages={m} chart={analysis === "chart"} readonly={props.readonly} onSave={item => run(() => controller.update(saveSheetAnalysis(workbook, sheet.id, item)))}/>}
    {!!sheet.analyses?.length && <section aria-label={m.savedViews} className="dn-sheet-saved-views"><h3>{m.savedViews}</h3><p>{m.saveViewHint}</p>{sheet.analyses.map(item => <details key={item.id}><summary>{item.title}</summary><button type="button" disabled={props.readonly} onClick={() => run(() => controller.update(updateWorksheet(workbook, sheet.id, draft => { draft.analyses = draft.analyses?.filter(view => view.id !== item.id); })))}>{m.remove}</button><AnalysisPanel workbook={workbook} range={item.range} messages={m} chart={item.kind === "chart"} initial={item} readonly={props.readonly} onSave={view => run(() => controller.update(saveSheetAnalysis(workbook, sheet.id, view)))}/></details>)}</section>}
  </section>;
}
