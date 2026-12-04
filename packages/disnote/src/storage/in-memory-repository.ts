import { LIBRARY_MESSAGES } from "../core/messages.js";
import type { BlockRegistry, DisNoteDocument } from "../core/index.js";
import {
  checksum,
  CURRENT_SCHEMA_VERSION,
  extractDocumentPlainText,
  InvalidDocumentError,
  validateDocument,
} from "../core/index.js";
import type {
  ArchiveDocumentInput,
  DocumentKind,
  DocumentRepository,
  DocumentRevision,
  DocumentRevisionSummary,
  PublishDocumentInput,
  PublishedDocument,
  PublishedSlugQuery,
  SaveDraftInput,
  SaveDraftResult,
  StoredDocument,
  UnpublishDocumentInput,
} from "./document-repository.js";
import { DOCUMENT_STORE_ERRORS, draftFingerprint } from './document-state.js';

export interface CreateDocumentInput {
  slug: string;
  locale: string;
  kind: DocumentKind;
  title: string;
  actor: string;
  document: DisNoteDocument;
}

export interface InMemoryRepositoryOptions {
  registry: BlockRegistry;
  now?: () => string;
}

/**
 * Reference DocumentRepository used by contract tests and demos. Enforces
 * optimistic concurrency, idempotency and immutable published revisions.
 * Not for production persistence.
 */
export class InMemoryDocumentRepository implements DocumentRepository {
  private readonly stored = new Map<string, StoredDocument>();
  private readonly revisions = new Map<string, DocumentRevision[]>();
  private readonly idempotency = new Map<string, { revision: number; fingerprint: string }>();
  private readonly registry: BlockRegistry;
  private readonly now: () => string;

  constructor(options: InMemoryRepositoryOptions) {
    this.registry = options.registry;
    this.now = options.now ?? (() => new Date().toISOString());
  }

  async create(input: CreateDocumentInput): Promise<StoredDocument> {
    this.assertValidDocument(input.document);
    if (this.stored.has(input.document.id)) {
      throw new Error(
        LIBRARY_MESSAGES.documentAlreadyExists(input.document.id)
      );
    }
    if (
      [...this.stored.values()].some(
        (item) => item.slug === input.slug && item.locale === input.locale
      )
    ) {
      throw new Error(
        LIBRARY_MESSAGES.slugAlreadyExists(input.slug, input.locale)
      );
    }
    const ts = this.now();
    const stored: StoredDocument = {
      id: input.document.id,
      slug: input.slug,
      locale: input.locale,
      kind: input.kind,
      title: input.title,
      status: "draft",
      currentRevision: 1,
      schemaVersion: input.document.schemaVersion,
      createdBy: input.actor,
      createdAt: ts,
      updatedAt: ts,
    };
    this.stored.set(stored.id, clone(stored));
    this.revisions.set(stored.id, [
      this.makeRevision(input.document, 1, input.actor, "editor", ts),
    ]);
    return clone(stored);
  }

  async getById(id: string): Promise<StoredDocument | null> {
    const stored = this.stored.get(id);
    return stored ? clone(stored) : null;
  }

  async getPublishedBySlug(
    query: PublishedSlugQuery
  ): Promise<PublishedDocument | null> {
    for (const stored of this.stored.values()) {
      if (
        stored.slug === query.slug &&
        stored.locale === query.locale &&
        stored.status === "published" &&
        stored.publishedRevision !== undefined
      ) {
        const revision = this.revisionOf(stored.id, stored.publishedRevision);
        if (revision)
          return { stored: clone(stored), revision: clone(revision) };
      }
    }
    return null;
  }

  async saveDraft(input: SaveDraftInput): Promise<SaveDraftResult> {
    const stored = this.stored.get(input.documentId);
    if (!stored) return { ok: false, reason: "not-found" };
    if (input.document.id !== input.documentId) {
      throw new InvalidDocumentError(
        `Draft document id "${input.document.id}" does not match target "${input.documentId}".`,
        [
          {
            path: "id",
            code: "document-id-mismatch",
            message: LIBRARY_MESSAGES.DOCUMENT_ID_MISMATCH,
          },
        ]
      );
    }
    this.assertValidDocument(input.document);

    const fingerprint = draftFingerprint(input);
    const idempotencyKey = JSON.stringify([input.documentId, input.idempotencyKey]);
    const seen = this.idempotency.get(idempotencyKey);
    if (seen !== undefined) { if (seen.fingerprint !== fingerprint) throw new Error(DOCUMENT_STORE_ERRORS.IDEMPOTENCY); return { ok: true, revision: seen.revision }; }

    if (input.expectedRevision !== stored.currentRevision) {
      return {
        ok: false,
        reason: "revision-conflict",
        currentRevision: stored.currentRevision,
      };
    }

    const nextRevision = stored.currentRevision + 1;
    const ts = this.now();
    const list = this.revisions.get(input.documentId)!;
    list.push(
      this.makeRevision(input.document, nextRevision, input.actor, "editor", ts)
    );
    const updated: StoredDocument = {
      ...stored,
      currentRevision: nextRevision,
      title: input.document.metadata.title ?? stored.title,
      schemaVersion: input.document.schemaVersion,
      updatedAt: ts,
    };
    this.stored.set(stored.id, updated);
    this.idempotency.set(idempotencyKey, { revision: nextRevision, fingerprint });
    return { ok: true, revision: nextRevision };
  }

  async publish(input: PublishDocumentInput): Promise<PublishedDocument> {
    const stored = this.requireStored(input.documentId);
    const revision = this.revisionOf(stored.id, input.revision);
    if (!revision)
      throw new Error(
        LIBRARY_MESSAGES.revisionNotFound(input.revision, stored.id)
      );
    const updated: StoredDocument = {
      ...stored,
      status: "published",
      publishedRevision: input.revision,
      updatedAt: this.now(),
    };
    this.stored.set(stored.id, updated);
    return { stored: clone(updated), revision: clone(revision) };
  }

  async unpublish(input: UnpublishDocumentInput): Promise<void> {
    const stored = this.requireStored(input.documentId);
    const next: StoredDocument = {
      ...stored,
      status: "draft",
      updatedAt: this.now(),
    };
    delete next.publishedRevision;
    this.stored.set(stored.id, next);
  }

  async archive(input: ArchiveDocumentInput): Promise<void> {
    const stored = this.requireStored(input.documentId);
    this.stored.set(stored.id, {
      ...stored,
      status: "archived",
      updatedAt: this.now(),
    });
  }

  async listRevisions(documentId: string): Promise<DocumentRevisionSummary[]> {
    const list = this.revisions.get(documentId) ?? [];
    return list.map((r) => ({
      documentId: r.documentId,
      revision: r.revision,
      checksum: r.checksum,
      createdBy: r.createdBy,
      createdAt: r.createdAt,
      source: r.source,
    }));
  }

  async getRevision(
    documentId: string,
    revision: number
  ): Promise<DocumentRevision | null> {
    const found = this.revisionOf(documentId, revision);
    return found ? clone(found) : null;
  }

  /* ------------------------------- internals ------------------------------ */

  private makeRevision(
    document: DisNoteDocument,
    revision: number,
    actor: string,
    source: DocumentRevision["source"],
    ts: string
  ): DocumentRevision {
    return {
      documentId: document.id,
      revision,
      document: clone(document),
      plainText: extractDocumentPlainText(document, this.registry),
      checksum: checksum(document),
      createdBy: actor,
      createdAt: ts,
      source,
    };
  }

  private revisionOf(
    documentId: string,
    revision: number
  ): DocumentRevision | null {
    return (
      (this.revisions.get(documentId) ?? []).find(
        (r) => r.revision === revision
      ) ?? null
    );
  }

  private requireStored(id: string): StoredDocument {
    const stored = this.stored.get(id);
    if (!stored) throw new Error(LIBRARY_MESSAGES.documentNotFound(id));
    return stored;
  }

  private assertValidDocument(document: DisNoteDocument): void {
    // Legacy block props may only become valid after their registered
    // migration runs. Still enforce the envelope/tree contract at rest, and
    // apply current block validators once the document reaches this schema.
    const validation = validateDocument(document, {
      registry:
        document.schemaVersion === CURRENT_SCHEMA_VERSION
          ? this.registry
          : undefined,
    });
    if (!validation.ok) {
      throw new InvalidDocumentError(
        LIBRARY_MESSAGES.DOCUMENT_REPOSITORY_VALIDATION_FAILED,
        validation.issues
      );
    }
  }
}

function clone<T>(value: T): T {
  return structuredClone(value);
}
