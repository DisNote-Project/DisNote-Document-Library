import { SHEET_RUNTIME, SPREADSHEET_ERRORS } from "./constants.js";
import { sha256Hex } from "./hash.js";
import { assertDataValidation } from "./rules.js";
import type { SpreadsheetWorkbook } from "./model.js";
import { assertWorkbook } from "./validation.js";

export interface WorkbookStoreState {
  id: string;
  revision: number;
  workbook: SpreadsheetWorkbook;
  idempotency: Record<string, number>;
  fingerprints?: Record<string, string>;
  history?: SpreadsheetWorkbook[];
}

export interface WorkbookStateRepository {
  read(id: string): Promise<WorkbookStoreState | null>;
  write(state: WorkbookStoreState, expectedRevision: number | null): Promise<boolean>;
}

export type CreateWorkbookResult = { ok: true; workbook: SpreadsheetWorkbook } | { ok: false; reason: "already-exists" };
export type SaveWorkbookResult = { ok: true; workbook: SpreadsheetWorkbook; idempotent: boolean } | { ok: false; reason: "not-found" | "revision-conflict"; currentRevision?: number };

export class RevisionWorkbookRepository {
  constructor(private readonly states: WorkbookStateRepository) {}

  async create(workbook: SpreadsheetWorkbook): Promise<CreateWorkbookResult> {
    const candidate = structuredClone(assertWorkbook(workbook));
    assertDataValidation(candidate);
    candidate.revision = 1;
    const state = boundedState({ id: candidate.id, revision: 1, workbook: candidate, idempotency: {}, fingerprints: {}, history: [] });
    return await this.states.write(state, null) ? { ok: true, workbook: structuredClone(candidate) } : { ok: false, reason: "already-exists" };
  }

  async get(id: string): Promise<SpreadsheetWorkbook | null> {
    const state = await this.states.read(id);
    return state ? structuredClone(state.workbook) : null;
  }

  async save(input: { workbook: SpreadsheetWorkbook; expectedRevision: number; idempotencyKey: string }): Promise<SaveWorkbookResult> {
    assertWorkbook(input.workbook);
    assertDataValidation(input.workbook);
    if (!input.idempotencyKey || input.idempotencyKey.length > 200 || !Number.isInteger(input.expectedRevision) || input.expectedRevision < 1) throw new Error(SPREADSHEET_ERRORS.INVALID_WORKBOOK);
    const fingerprint = sha256Hex(stableJson({ workbook: input.workbook, expectedRevision: input.expectedRevision }));
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const current = await this.states.read(input.workbook.id);
      if (!current) return { ok: false, reason: "not-found" };
      const completedRevision = Object.hasOwn(current.idempotency, input.idempotencyKey) ? current.idempotency[input.idempotencyKey] : undefined;
      if (completedRevision !== undefined) {
        if (current.fingerprints?.[input.idempotencyKey] && current.fingerprints[input.idempotencyKey] !== fingerprint) throw new Error(SPREADSHEET_ERRORS.IDEMPOTENCY_CONFLICT);
        return { ok: true, workbook: structuredClone(current.workbook), idempotent: true };
      }
      if (current.revision !== input.expectedRevision) return { ok: false, reason: "revision-conflict", currentRevision: current.revision };
      const next = structuredClone(assertWorkbook(input.workbook));
      next.revision = current.revision + 1;
      const state: WorkbookStoreState = {
        id: current.id,
        revision: next.revision,
        workbook: next,
        idempotency: Object.fromEntries([...Object.entries(current.idempotency), [input.idempotencyKey, next.revision]].slice(-SHEET_RUNTIME.RECEIPT_LIMIT)),
        fingerprints: Object.fromEntries([...Object.entries(current.fingerprints ?? {}), [input.idempotencyKey, fingerprint]].slice(-SHEET_RUNTIME.RECEIPT_LIMIT)),
        history: [...(current.history ?? []), structuredClone(current.workbook)].slice(-SHEET_RUNTIME.HISTORY_LIMIT + 1),
      };
      if (await this.states.write(boundedState(state), current.revision)) return { ok: true, workbook: structuredClone(next), idempotent: false };
    }
    const latest = await this.states.read(input.workbook.id);
    return { ok: false, reason: "revision-conflict", ...(latest ? { currentRevision: latest.revision } : {}) };
  }

  async history(id: string): Promise<SpreadsheetWorkbook[]> {
    const state = await this.states.read(id);
    return structuredClone(state ? [...(state.history ?? []), state.workbook] : []);
  }
}

function boundedState(state: WorkbookStoreState): WorkbookStoreState {
  const encoder = new TextEncoder();
  while (encoder.encode(JSON.stringify(state)).byteLength > SHEET_RUNTIME.STATE_BYTE_LIMIT && state.history?.length) state.history.shift();
  if (encoder.encode(JSON.stringify(state)).byteLength > SHEET_RUNTIME.STATE_BYTE_LIMIT) throw new Error(SPREADSHEET_ERRORS.LIMIT_EXCEEDED);
  return state;
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value).filter(([, item]) => item !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(",")}}`;
  return JSON.stringify(value);
}

export class InMemoryWorkbookStateRepository implements WorkbookStateRepository {
  private readonly states = new Map<string, WorkbookStoreState>();

  async read(id: string): Promise<WorkbookStoreState | null> {
    const value = this.states.get(id);
    return value ? structuredClone(value) : null;
  }

  async write(state: WorkbookStoreState, expectedRevision: number | null): Promise<boolean> {
    const current = this.states.get(state.id);
    if (expectedRevision === null) {
      if (current) return false;
    } else if (!current || current.revision !== expectedRevision) return false;
    this.states.set(state.id, structuredClone(state));
    return true;
  }
}
