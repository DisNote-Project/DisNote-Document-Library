import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { applyWorkbookCommands, type WorkbookCommand } from "../commands.js";
import { SHEET_RUNTIME } from "../constants.js";
import type { SpreadsheetWorkbook } from "../model.js";
import { WorkbookSession, type WorkbookTransport, type WorkbookDraftStore } from "../session.js";

export function useWorkbook(initial: SpreadsheetWorkbook, transport?: WorkbookTransport, onChange?: (workbook: SpreadsheetWorkbook) => void, drafts?: WorkbookDraftStore) {
  const session = useMemo(() => new WorkbookSession(initial, transport, undefined, drafts), [initial.id, transport, drafts]);
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  const past = useRef<SpreadsheetWorkbook[]>([]), future = useRef<SpreadsheetWorkbook[]>([]);
  const [historyVersion, setHistoryVersion] = useState(0);
  useEffect(() => { past.current = []; future.current = []; setHistoryVersion(value => value + 1); }, [session]);
  useEffect(() => { onChange?.(state.workbook); }, [state.workbook, onChange]);
  useEffect(() => { void session.recover(); }, [session]);
  useEffect(() => {
    if (!transport) return;
    const unsubscribe = transport.subscribe?.(() => void session.refresh());
    const interval = setInterval(() => void session.refresh(), SHEET_RUNTIME.POLL_INTERVAL);
    void session.refresh();
    return () => { unsubscribe?.(); clearInterval(interval); };
  }, [session, transport]);
  useEffect(() => { if (transport && state.status === "dirty") { const timer = setTimeout(() => void session.save(), SHEET_RUNTIME.SAVE_DELAY); return () => clearTimeout(timer); } }, [session, transport, state]);
  const update = (workbook: SpreadsheetWorkbook) => {
    past.current = [...past.current.slice(-SHEET_RUNTIME.HISTORY_LIMIT + 1), state.workbook]; future.current = [];
    session.edit(workbook); setHistoryVersion(value => value + 1);
  };
  const travel = (back: boolean) => {
    const source = back ? past : future, target = back ? future : past, workbook = source.current.pop();
    if (workbook) { target.current.push(state.workbook); session.edit({ ...workbook, revision: state.workbook.revision + 1, metadata: { ...workbook.metadata, updatedAt: new Date().toISOString() } }); setHistoryVersion(value => value + 1); }
  };
  return { state, session, update, command: (...commands: WorkbookCommand[]) => update(applyWorkbookCommands(state.workbook, commands)), undo: () => travel(true), redo: () => travel(false), canUndo: historyVersion >= 0 && past.current.length > 0, canRedo: future.current.length > 0 };
}
