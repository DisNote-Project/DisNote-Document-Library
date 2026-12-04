import type { BlockRegistry } from '@disnote/core';
import { createMongoDocumentRepository, type MongoDocumentStateCollection } from '@disnote/core/persistence/mongodb';
import { createDocumentAIHttpHandler, type DocumentAIService } from '@disnote/core/search-ai';
import { DocumentService, createDocumentHttpHandler, type DocumentPolicy, type DocumentEvents, type DocumentRetentionOptions } from '@disnote/core/storage';
import { MongoWorkbookStateRepository, RevisionWorkbookRepository, WorkbookService, createWorkbookAIHttpHandler, createWorkbookHttpHandler, type MongoWorkbookCollection, type SpreadsheetAIService, type WorkbookPolicy, type WorkbookEvents } from '@disnote/sheets';

export const CONTENT_HOST = {
  DOCUMENTS: '/api/content/documents/',
  WORKBOOKS: '/api/content/workbooks/',
  DOCUMENT_AI: '/api/content/ai/documents/',
  WORKBOOK_AI: '/api/content/ai/workbooks/',
} as const;
export interface ContentHostDependencies {
  /** Supply collection ports already scoped to the trusted host workspace/tenant. */
  documents: MongoDocumentStateCollection;
  workbooks: MongoWorkbookCollection;
  registry: BlockRegistry;
  documentPolicy: DocumentPolicy;
  workbookPolicy: WorkbookPolicy;
  authenticate(request: Request): Promise<string | null>;
  documentEvents?: DocumentEvents;
  workbookEvents?: WorkbookEvents;
  retention?: DocumentRetentionOptions;
  documentAI?: DocumentAIService;
  workbookAI?: SpreadsheetAIService;
}

/** Backend composition example; no Mongo driver, React or editor is imported. */
export async function createContentHost(input: ContentHostDependencies) {
  const documentStore = createMongoDocumentRepository({ registry: input.registry, collection: input.documents, retention: input.retention });
  const workbookStore = new MongoWorkbookStateRepository(input.workbooks);
  await Promise.all([documentStore.states.initialize(), workbookStore.initialize()]);
  const documents = new DocumentService(documentStore.documents, input.documentPolicy, input.documentEvents);
  const workbooks = new WorkbookService(new RevisionWorkbookRepository(workbookStore), input.workbookPolicy, input.workbookEvents);
  const documentHandler = createDocumentHttpHandler({ service: documents, authenticate: input.authenticate, prefix: CONTENT_HOST.DOCUMENTS });
  const workbookHandler = createWorkbookHttpHandler({ service: workbooks, authenticate: input.authenticate, prefix: CONTENT_HOST.WORKBOOKS });
  const documentAIHandler = input.documentAI ? createDocumentAIHttpHandler({ service: input.documentAI, authenticate: input.authenticate, prefix: CONTENT_HOST.DOCUMENT_AI }) : undefined;
  const workbookAIHandler = input.workbookAI ? createWorkbookAIHttpHandler({ service: input.workbookAI, authenticate: input.authenticate, prefix: CONTENT_HOST.WORKBOOK_AI }) : undefined;
  return { documents, workbooks, async handle(request: Request) {
    const path = new URL(request.url).pathname;
    if (documentAIHandler && path.startsWith(CONTENT_HOST.DOCUMENT_AI)) return documentAIHandler(request);
    if (workbookAIHandler && path.startsWith(CONTENT_HOST.WORKBOOK_AI)) return workbookAIHandler(request);
    if (path.startsWith(CONTENT_HOST.DOCUMENTS)) return documentHandler(request);
    if (path.startsWith(CONTENT_HOST.WORKBOOKS)) return workbookHandler(request);
    return Response.json({ error: 'content-not-found' }, { status: 404, headers: { 'cache-control': 'no-store' } });
  } };
}
