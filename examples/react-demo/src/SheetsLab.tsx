import React, { useEffect, useMemo, useState } from "react";
import { createWorkbook, setCell, InMemoryWorkbookStateRepository, RevisionWorkbookRepository, WorkbookService, type SpreadsheetWorkbook } from "../../../packages/sheets/src/index.js";
import { BrowserWorkbookDraftStore, IndexedDBWorkbookStateRepository } from "../../../packages/sheets/src/browser.js";
import { SpreadsheetEditor, sheetMessages } from "../../../packages/sheets/src/react/index.js";
import "../../../packages/sheets/styles.css";

const DEMO = { ID: "sheets-demo", TITLE: "DisNote Sheets", DATABASE: "disnote-sheets-demo-v1", CHANNEL: "disnote-sheets-demo", ACTOR: "local-demo", TAB: "disnote-sheets-tab" } as const;
export function SheetsLab() {
  const [workbook, setWorkbook] = useState<SpreadsheetWorkbook | null>(null), [failed, setFailed] = useState(false), [locale, setLocale] = useState("vi"), m = sheetMessages(locale);
  const service = useMemo(() => new WorkbookService(new RevisionWorkbookRepository(typeof indexedDB === "undefined" ? new InMemoryWorkbookStateRepository() : new IndexedDBWorkbookStateRepository(DEMO.DATABASE)), { async assert(actor, id) { if (actor !== DEMO.ACTOR || id !== DEMO.ID) throw new Error("spreadsheet-access-denied"); } }), []);
  const draftStore = useMemo(() => { try { let tab = sessionStorage.getItem(DEMO.TAB); if (!tab) { tab = crypto.randomUUID(); sessionStorage.setItem(DEMO.TAB, tab); } return new BrowserWorkbookDraftStore(`${DEMO.ACTOR}:${tab}`); } catch { return undefined; } }, []);
  const transport = useMemo(() => ({ read: () => service.read(DEMO.ACTOR, DEMO.ID), history: () => service.history(DEMO.ACTOR, DEMO.ID), restore: (input: { revision: number; expectedRevision: number; idempotencyKey: string }) => service.restore(DEMO.ACTOR, DEMO.ID, input.revision, input.expectedRevision, input.idempotencyKey), async save(input: Parameters<typeof service.save>[1]) {
    const result = await service.save(DEMO.ACTOR, input);
    if (result.ok && typeof BroadcastChannel !== "undefined") { const channel = new BroadcastChannel(DEMO.CHANNEL); channel.postMessage({ revision: result.workbook.revision }); channel.close(); }
    return result;
  }, subscribe(listener: () => void) { if (typeof BroadcastChannel === "undefined") return () => {}; const channel = new BroadcastChannel(DEMO.CHANNEL); channel.onmessage = listener; return () => channel.close(); } }), [service]);
  useEffect(() => {
    let mounted = true;
    void (async () => {
      let existing = await service.read(DEMO.ACTOR, DEMO.ID);
      if (!existing) {
        let initial = createWorkbook({ id: DEMO.ID, title: DEMO.TITLE, locale: "vi" }); const sheet = initial.activeSheetId;
        for (const [address, value] of Object.entries({ A1: "Item", B1: "Amount", A2: "Design", B2: 120, A3: "Engineering", B3: 250 })) initial = setCell(initial, sheet, address, { value });
        initial = setCell(initial, sheet, "B4", { formula: "=SUM(B2:B3)" });
        await service.create(DEMO.ACTOR, initial); existing = await service.read(DEMO.ACTOR, DEMO.ID);
      }
      if (mounted) setWorkbook(existing);
    })().catch(() => { if (mounted) setFailed(true); });
    return () => { mounted = false; };
  }, [service]);
  return <main style={{ maxWidth: 1600, margin: "24px auto", padding: 12 }}><label>{m.locale}<select value={locale} onChange={event => setLocale(event.target.value)}><option value="vi">Tiếng Việt</option><option value="en">English</option></select></label>{failed ? <p role="alert">{m.error}</p> : workbook ? <SpreadsheetEditor initialWorkbook={workbook} transport={transport} draftStore={draftStore} locale={locale}/> : <p role="status">{m.saving}</p>}</main>;
}
