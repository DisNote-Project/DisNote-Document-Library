import { canonicalJson, checksum } from '../core/index.js';
import { sha256Hex } from '../core/serialization/sha256.js';
import type { SaveDraftInput } from './document-repository.js';
import type { DocumentStoreState } from './revision-repository.js';

export const DOCUMENT_STORE_ERRORS = {
  INVALID: 'invalid-revision-document', IDEMPOTENCY: 'document-idempotency-conflict',
  LIMIT: 'document-store-limit-exceeded',
} as const;
export const DOCUMENT_RETENTION = { RECOMMENDED_HISTORY: 50, RECEIPTS: 256, BYTES: 12 * 1024 * 1024, KEY_LENGTH: 200 } as const;
export interface DocumentRetentionOptions { historyLimit?: number; receiptLimit?: number; maxStateBytes?: number }

export function draftFingerprint(input: SaveDraftInput): string {
  if (!input.actor || input.actor.length > DOCUMENT_RETENTION.KEY_LENGTH || !input.idempotencyKey || input.idempotencyKey.length > DOCUMENT_RETENTION.KEY_LENGTH || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1) throw new Error(DOCUMENT_STORE_ERRORS.INVALID);
  return sha256Hex(canonicalJson({ actor: input.actor, expectedRevision: input.expectedRevision, checksum: checksum(input.document) }));
}

/** Old receipts can be verified from their immutable revision without trusting a reused key. */
export function verifyDraftReceipt(state: DocumentStoreState, input: SaveDraftInput, fingerprint: string, revision: number): void {
  const known = state.fingerprints?.[input.idempotencyKey];
  if (known !== undefined) { if (known !== fingerprint) throw new Error(DOCUMENT_STORE_ERRORS.IDEMPOTENCY); return; }
  const saved = state.revisions.find(item => item.revision === revision);
  if (!saved || saved.createdBy !== input.actor || saved.checksum !== checksum(input.document) || revision !== input.expectedRevision + 1) throw new Error(DOCUMENT_STORE_ERRORS.IDEMPOTENCY);
}

/** History pruning is opt-in; default byte overflow rejects the write without deleting history. */
export function boundDocumentState(state: DocumentStoreState, options: DocumentRetentionOptions = {}): DocumentStoreState {
  const history = options.historyLimit ?? Number.MAX_SAFE_INTEGER, receipts = options.receiptLimit ?? DOCUMENT_RETENTION.RECEIPTS, bytes = options.maxStateBytes ?? DOCUMENT_RETENTION.BYTES;
  if (!Number.isSafeInteger(history) || history < 2 || !Number.isSafeInteger(receipts) || receipts < 1 || !Number.isSafeInteger(bytes) || bytes < 1) throw new Error(DOCUMENT_STORE_ERRORS.INVALID);
  const retained = Object.entries(state.idempotency).sort((a, b) => a[1] - b[1]).slice(-receipts);
  state.idempotency = Object.fromEntries(retained);
  state.fingerprints = Object.fromEntries(retained.flatMap(([key]) => state.fingerprints && Object.prototype.hasOwnProperty.call(state.fingerprints, key) ? [[key, state.fingerprints[key]!]] : []));
  const evict = () => { const index = state.revisions.findIndex(item => item.revision !== state.stored.currentRevision && item.revision !== state.stored.publishedRevision); if (index < 0) return undefined; return state.revisions.splice(index, 1)[0]; };
  while (state.revisions.length > history && evict()) { /* Keep pinned revisions. */ }
  const encoder = new TextEncoder(); let size = encoder.encode(JSON.stringify(state)).byteLength;
  while (options.historyLimit !== undefined && size > bytes) { const before = state.revisions.length, removed = evict(); if (!removed) break; size -= encoder.encode(JSON.stringify(removed)).byteLength + (before > 1 ? 1 : 0); }
  if (size > bytes) throw new Error(DOCUMENT_STORE_ERRORS.LIMIT);
  return state;
}
