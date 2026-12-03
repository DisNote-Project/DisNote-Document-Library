import { SPREADSHEET_ERRORS } from "./constants.js";
import type { SpreadsheetWorkbook } from "./model.js";
import type { RevisionWorkbookRepository, SaveWorkbookResult } from "./persistence.js";
import { assertDataValidation, protectedWorkbookChanged, validationRulesChanged } from "./rules.js";
import { assertWorkbook } from "./validation.js";

export interface WorkbookPolicy { assert(actor: string, workbookId: string, action: "create" | "read" | "write" | "manage"): Promise<void> }
export interface WorkbookChange { workbookId: string; revision: number }
/** Notifications are hints. Read/history and the durable revision remain the source of truth. */
export interface WorkbookEvents { publish(event: WorkbookChange): Promise<void> }

export class WorkbookService {
  constructor(private readonly repository: RevisionWorkbookRepository, private readonly policy: WorkbookPolicy, private readonly events?: WorkbookEvents) {}
  private async authorize(actor: string, id: string, action: Parameters<WorkbookPolicy["assert"]>[2]): Promise<void> {
    if (!actor || !this.policy) throw new Error(SPREADSHEET_ERRORS.DENIED);
    await this.policy.assert(actor, id, action);
  }
  async read(actor: string, id: string): Promise<SpreadsheetWorkbook | null> { await this.authorize(actor, id, "read"); return this.repository.get(id); }
  async create(actor: string, workbook: SpreadsheetWorkbook) {
    await this.authorize(actor, workbook.id, "create");
    assertWorkbook(workbook); assertDataValidation(workbook);
    const result = await this.repository.create({ ...workbook, metadata: { ...workbook.metadata, createdBy: actor, updatedBy: actor } });
    if (result.ok) await this.notify(result.workbook);
    return result;
  }
  async save(actor: string, input: { workbook: SpreadsheetWorkbook; expectedRevision: number; idempotencyKey: string }): Promise<SaveWorkbookResult> {
    await this.authorize(actor, input.workbook.id, "write");
    const current = await this.repository.get(input.workbook.id);
    if (!current) return { ok: false, reason: "not-found" };
    assertWorkbook(input.workbook); assertDataValidation(input.workbook);
    if (protectedWorkbookChanged(current, input.workbook) || validationRulesChanged(current, input.workbook)) await this.authorize(actor, input.workbook.id, "manage");
    // Ownership metadata is server-owned. Keep request timestamps stable for retried receipts.
    const workbook = { ...input.workbook, metadata: { ...input.workbook.metadata, createdAt: current.metadata.createdAt, createdBy: current.metadata.createdBy, updatedBy: actor } };
    const result = await this.repository.save({ ...input, workbook });
    if (result.ok && !result.idempotent) await this.notify(result.workbook);
    return result;
  }
  async history(actor: string, id: string): Promise<SpreadsheetWorkbook[]> { await this.authorize(actor, id, "read"); return this.repository.history(id); }
  async restore(actor: string, id: string, revision: number, expectedRevision: number, idempotencyKey: string): Promise<SaveWorkbookResult> {
    await this.authorize(actor, id, "manage");
    const snapshot = (await this.repository.history(id)).find(item => item.revision === revision);
    if (!snapshot) throw new Error(SPREADSHEET_ERRORS.HISTORY_NOT_FOUND);
    return this.save(actor, { workbook: snapshot, expectedRevision, idempotencyKey });
  }
  private async notify(workbook: SpreadsheetWorkbook): Promise<void> {
    try { await this.events?.publish({ workbookId: workbook.id, revision: workbook.revision }); } catch { /* A failed hint cannot undo a durable save. Clients reconcile by revision. */ }
  }
}
