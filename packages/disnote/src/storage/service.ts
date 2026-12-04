import type { DocumentRepository, DocumentRevision, SaveDraftInput, SaveDraftResult, StoredDocument } from './document-repository.js';
import type { CreateDocumentInput } from './in-memory-repository.js';
import { DocumentHistoryService } from './history.js';

export const DOCUMENT_SERVICE_ERRORS = { DENIED: 'document-access-denied', MISSING: 'document-not-found', INVALID: 'invalid-document-revision' } as const;
export type DocumentAction = 'create' | 'read' | 'write' | 'publish' | 'manage';
export interface DocumentPolicy { assert(actor: string, documentId: string, action: DocumentAction): Promise<void> }
export interface DocumentEvents { publish(event: { documentId: string; revision: number }): Promise<void> }
export interface DocumentCreator { create(input: CreateDocumentInput): Promise<StoredDocument> }

/** Host identity/policy is mandatory. The caller cannot supply an actor inside a draft. */
export class DocumentService {
  constructor(private readonly repository: DocumentRepository & DocumentCreator, private readonly policy: DocumentPolicy, private readonly events?: DocumentEvents) {}
  private async authorize(actor: string, id: string, action: DocumentAction) {
    if (!actor || !this.policy) throw new Error(DOCUMENT_SERVICE_ERRORS.DENIED);
    await this.policy.assert(actor, id, action);
  }
  async create(actor: string, input: Omit<CreateDocumentInput, 'actor'>) {
    await this.authorize(actor, input.document.id, 'create');
    const stored = await this.repository.create({ ...input, actor }); await this.notify(stored.id, stored.currentRevision); return stored;
  }
  async read(actor: string, id: string) {
    await this.authorize(actor, id, 'read');
    for (let attempt = 0; attempt < 3; attempt++) {
      const stored = await this.repository.getById(id); if (!stored) return null;
      const revision = await this.repository.getRevision(id, stored.currentRevision);
      if (revision) return { stored, revision };
    }
    throw new Error(DOCUMENT_SERVICE_ERRORS.MISSING);
  }
  async save(actor: string, input: Omit<SaveDraftInput, 'actor'>): Promise<SaveDraftResult> {
    await this.authorize(actor, input.documentId, 'write');
    const result = await this.repository.saveDraft({ ...input, actor }); if (result.ok) await this.notify(input.documentId, result.revision); return result;
  }
  async history(actor: string, id: string) { await this.authorize(actor, id, 'read'); return this.repository.listRevisions(id); }
  async revision(actor: string, id: string, revision: number): Promise<DocumentRevision> {
    return new DocumentHistoryService(this.repository, { assert: (subject, documentId) => this.authorize(subject, documentId, 'read') }).revision(actor, id, revision);
  }
  async restore(actor: string, id: string, revision: number, expectedRevision: number, idempotencyKey: string) {
    await this.authorize(actor, id, 'manage');
    const snapshot = await this.revision(actor, id, revision);
    return this.save(actor, { documentId: id, expectedRevision, idempotencyKey, document: snapshot.document });
  }
  async publish(actor: string, id: string, revision: number) {
    await this.authorize(actor, id, 'publish');
    if (!Number.isSafeInteger(revision) || revision < 1) throw new Error(DOCUMENT_SERVICE_ERRORS.INVALID);
    const result = await this.repository.publish({ documentId: id, revision, actor }); await this.notify(id, result.stored.currentRevision); return result;
  }
  async unpublish(actor: string, id: string) { await this.authorize(actor, id, 'publish'); await this.repository.unpublish({ documentId: id, actor }); }
  async archive(actor: string, id: string) { await this.authorize(actor, id, 'manage'); await this.repository.archive({ documentId: id, actor }); }
  private async notify(id: string, revision: number) { try { await this.events?.publish({ documentId: id, revision }); } catch { /* Durable data is authoritative; consumers reconcile duplicate/missed hints. */ } }
}
