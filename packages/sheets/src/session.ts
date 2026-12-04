import type { SpreadsheetWorkbook } from "./model.js";
import type { SaveWorkbookResult } from "./persistence.js";
import { assertWorkbook } from "./validation.js";
import { SPREADSHEET_ERRORS } from './constants.js';

export interface WorkbookTransport {
  read(): Promise<SpreadsheetWorkbook | null>;
  save(input: { workbook: SpreadsheetWorkbook; expectedRevision: number; idempotencyKey: string }): Promise<SaveWorkbookResult>;
  subscribe?(listener: () => void): () => void;
  history?(): Promise<SpreadsheetWorkbook[]>;
  restore?(input: { revision: number; expectedRevision: number; idempotencyKey: string }): Promise<SaveWorkbookResult>;
}
export type WorkbookSessionStatus = "saved" | "dirty" | "saving" | "conflict" | "error";
export interface WorkbookSessionState { workbook: SpreadsheetWorkbook; status: WorkbookSessionStatus; conflicts: string[] }
export interface WorkbookDraft { base: SpreadsheetWorkbook; workbook: SpreadsheetWorkbook }
export interface WorkbookDraftStore { read(id: string): Promise<WorkbookDraft | null>; write(id: string, draft: WorkbookDraft): Promise<void>; clear(id: string): Promise<void> }
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Non-overlapping cells merge; structural edits and competing changes remain explicit conflicts. */
export function mergeWorkbooks(base: SpreadsheetWorkbook, local: SpreadsheetWorkbook, remote: SpreadsheetWorkbook): { workbook: SpreadsheetWorkbook; conflicts: string[] } {
  const conflicts: string[] = [];
  const merge = (a: unknown, b: unknown, c: unknown, path: string): unknown => {
    if (same(b, a)) return c; if (same(c, a) || same(b, c)) return b;
    if (a && b && c && typeof a === "object" && typeof b === "object" && typeof c === "object" && !Array.isArray(a) && !Array.isArray(b) && !Array.isArray(c)) {
      const before = a as Record<string, unknown>, ours = b as Record<string, unknown>, theirs = c as Record<string, unknown>;
      return Object.fromEntries([...new Set([...Object.keys(before), ...Object.keys(ours), ...Object.keys(theirs)])].flatMap(key => { const value = merge(before[key], ours[key], theirs[key], `${path}/${key}`); return value === undefined ? [] : [[key, value]]; }));
    }
    conflicts.push(path); return b;
  };
  const sheets = [...new Set([...base.sheets, ...local.sheets, ...remote.sheets].map(sheet => sheet.id))].flatMap(id => {
    const result = merge(base.sheets.find(sheet => sheet.id === id), local.sheets.find(sheet => sheet.id === id), remote.sheets.find(sheet => sheet.id === id), `sheets/${id}`);
    return result ? [result] : [];
  }) as SpreadsheetWorkbook["sheets"];
  const order = merge(base.sheets.map(sheet => sheet.id), local.sheets.map(sheet => sheet.id), remote.sheets.map(sheet => sheet.id), 'sheetOrder') as string[];
  const ordered = [...order, ...sheets.map(sheet => sheet.id)].filter((id, index, all) => all.indexOf(id) === index).flatMap(id => { const sheet = sheets.find(item => item.id === id); return sheet ? [sheet] : []; });
  const workbook: SpreadsheetWorkbook = { ...remote, sheets: ordered, namedRanges: merge(base.namedRanges, local.namedRanges, remote.namedRanges, "namedRanges") as SpreadsheetWorkbook["namedRanges"], title: merge(base.title, local.title, remote.title, "title") as string, locale: merge(base.locale, local.locale, remote.locale, 'locale') as string, activeSheetId: local.activeSheetId, metadata: { ...remote.metadata, updatedAt: local.metadata.updatedAt, tags: merge(base.metadata.tags, local.metadata.tags, remote.metadata.tags, 'metadata/tags') as SpreadsheetWorkbook['metadata']['tags'], custom: merge(base.metadata.custom, local.metadata.custom, remote.metadata.custom, 'metadata/custom') as SpreadsheetWorkbook['metadata']['custom'] } };
  if (!workbook.sheets.some(sheet => sheet.id === workbook.activeSheetId)) workbook.activeSheetId = remote.activeSheetId;
  try { assertWorkbook(workbook); } catch { conflicts.push("workbook"); }
  return { workbook, conflicts };
}

export class WorkbookSession {
  private base: SpreadsheetWorkbook;
  private state: WorkbookSessionState;
  private listeners = new Set<() => void>();
  private pending?: { workbook: SpreadsheetWorkbook; expectedRevision: number; idempotencyKey: string };
  private pendingRestore?: { revision: number; expectedRevision: number; idempotencyKey: string };
  private running = false;
  private interacting = false;
  private draftWrites: Promise<void> = Promise.resolve();
  constructor(workbook: SpreadsheetWorkbook, private readonly transport?: WorkbookTransport, private readonly key: () => string = () => crypto.randomUUID(), private readonly drafts?: WorkbookDraftStore) { this.base = structuredClone(assertWorkbook(workbook)); this.state = { workbook: structuredClone(workbook), status: "saved", conflicts: [] }; }
  getSnapshot = (): WorkbookSessionState => this.state;
  private validateRemote(workbook: SpreadsheetWorkbook): SpreadsheetWorkbook { if (workbook.id !== this.base.id) throw new Error(SPREADSHEET_ERRORS.INVALID_WORKBOOK); return assertWorkbook(workbook); }
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  setInteracting(active: boolean): void { const previous = this.interacting; this.interacting = active; if (previous && !active) { this.publish({ ...this.state }); void this.refresh(); } }
  private publish(state: WorkbookSessionState): void { this.state = state; for (const listener of this.listeners) listener(); }
  private persistDraft(clear = false): void {
    if (!this.drafts) return;
    const draft = structuredClone({ base: this.base, workbook: this.state.workbook });
    this.draftWrites = this.draftWrites.catch(() => {}).then(() => clear ? this.drafts!.clear(draft.workbook.id) : this.drafts!.write(draft.workbook.id, draft)).catch(() => { this.publish({ ...this.state, status: "error" }); });
  }
  async recover(): Promise<void> {
    if (!this.drafts) return;
    try { const draft = await this.drafts.read(this.base.id); if (!draft || this.state.status !== "saved") return;
      assertWorkbook(draft.base); assertWorkbook(draft.workbook); if (draft.base.id !== this.base.id || draft.workbook.id !== this.base.id) return;
      this.base = draft.base; this.publish({ workbook: draft.workbook, status: "dirty", conflicts: [] }); await this.refresh();
    } catch { this.publish({ ...this.state, status: "error" }); }
  }
  edit(workbook: SpreadsheetWorkbook): void {
    if (workbook.id !== this.base.id) throw new Error("spreadsheet-invalid-workbook");
    this.publish({ workbook: structuredClone(assertWorkbook(workbook)), status: this.state.status === "conflict" ? "conflict" : "dirty", conflicts: this.state.conflicts });
    this.persistDraft();
  }
  async refresh(): Promise<void> {
    if (!this.transport || this.running || this.pending || this.pendingRestore || this.interacting) return;
    try { const remote = await this.transport.read(); if (!remote || this.running || this.pending || this.pendingRestore || this.interacting) return; this.validateRemote(remote); if (remote.revision <= this.base.revision) return;
      if (this.state.status === "saved") { this.base = remote; this.publish({ workbook: remote, status: "saved", conflicts: [] }); return; }
      const merged = mergeWorkbooks(this.base, this.state.workbook, remote);
      if (merged.conflicts.length) this.publish({ ...this.state, status: "conflict", conflicts: merged.conflicts });
      else { this.base = remote; this.publish({ workbook: merged.workbook, status: "dirty", conflicts: [] }); this.persistDraft(); }
    } catch { this.publish({ ...this.state, status: this.state.conflicts.length ? "conflict" : "error" }); }
  }
  /** Discard is explicit; no incoming event silently destroys a local draft. */
  async discard(): Promise<void> {
    if (this.running) return;
    try { const remote = this.transport ? await this.transport.read() : this.base;
      if (remote) { this.base = structuredClone(this.validateRemote(remote)); this.pending = undefined; this.pendingRestore = undefined; this.publish({ workbook: structuredClone(remote), status: "saved", conflicts: [] }); this.persistDraft(true); }
    } catch { this.publish({ ...this.state, status: 'error' }); }
  }
  /** Rebase is explicit after the user has inspected conflicts. The server still applies CAS. */
  async keepDraft(): Promise<void> {
    if (this.running) return;
    try { const remote = await this.transport?.read(); if (!remote) return;
      this.base = this.validateRemote(remote); this.pending = undefined; this.pendingRestore = undefined; this.publish({ ...this.state, status: "dirty", conflicts: [] }); this.persistDraft();
    } catch { this.publish({ ...this.state, status: 'error' }); }
  }
  async save(): Promise<void> {
    if (this.pendingRestore) return this.restore(this.pendingRestore.revision);
    if (!this.transport || this.running || this.interacting || this.state.status === "saved" || this.state.conflicts.length) return;
    this.running = true;
    const pending = this.pending ?? { workbook: structuredClone(this.state.workbook), expectedRevision: this.base.revision, idempotencyKey: this.key() };
    this.pending = pending; this.publish({ ...this.state, status: "saving" });
    try {
      const result = await this.transport.save(pending);
      if (!result.ok) {
        this.pending = undefined;
        if (result.reason === "revision-conflict") { this.publish({ ...this.state, status: "dirty" }); this.running = false; await this.refresh(); }
        else this.publish({ ...this.state, status: "error" });
        return;
      }
      this.validateRemote(result.workbook);
      const latest = this.state.workbook, unchanged = same(latest, pending.workbook);
      const merged = unchanged ? { workbook: result.workbook, conflicts: [] } : mergeWorkbooks(pending.workbook, latest, result.workbook);
      this.base = structuredClone(result.workbook); this.pending = undefined;
      this.publish({ workbook: structuredClone(merged.workbook), status: merged.conflicts.length ? "conflict" : unchanged ? "saved" : "dirty", conflicts: merged.conflicts });
      this.persistDraft(unchanged);
    } catch { this.publish({ ...this.state, status: "error" }); /* Retain the exact request/key when the commit outcome is unknown. */ }
    finally { this.running = false; }
  }
  async restore(revision: number): Promise<void> {
    if (!this.transport?.restore || this.running || this.pending || (!this.pendingRestore && this.state.status !== "saved")) return;
    this.running = true;
    const request = this.pendingRestore ?? { revision, expectedRevision: this.base.revision, idempotencyKey: this.key() }; this.pendingRestore = request;
    this.publish({ ...this.state, status: "saving" });
    try {
      const result = await this.transport.restore(request);
      if (!result.ok) { this.pendingRestore = undefined; this.publish({ ...this.state, status: "error" }); return; }
      const current = this.state.workbook, editedWhileSaving = !same(current, this.base);
      this.base = this.validateRemote(result.workbook); this.pendingRestore = undefined;
      this.publish({ workbook: editedWhileSaving ? current : structuredClone(result.workbook), status: editedWhileSaving ? "dirty" : "saved", conflicts: [] });
      this.persistDraft(!editedWhileSaving);
    } catch { this.publish({ ...this.state, status: "error" }); }
    finally { this.running = false; }
  }
}
