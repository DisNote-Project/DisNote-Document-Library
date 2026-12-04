import { InvalidDocumentError } from '../core/index.js';
import { DOCUMENT_SERVICE_ERRORS as E, type DocumentService } from './service.js';
import { DOCUMENT_STORE_ERRORS } from './document-state.js';
import { REVISION_ERRORS } from './revision-repository.js';
import { HISTORY_ERRORS } from './history.js';
import type { CreateDocumentInput } from './in-memory-repository.js';

export const DOCUMENT_HTTP = {
  PREFIX: '/documents/', MAX_BODY: 8 * 1024 * 1024, CONTENT_TYPE: 'content-type', JSON: 'application/json',
  FAILED: 'document-request-failed', BODY: 'invalid-document-body', METHOD: 'method-not-allowed', MEDIA: 'unsupported-media-type',
  ACTIONS: { HISTORY: 'history', REVISION: 'revisions', RESTORE: 'restore', PUBLISH: 'publish', UNPUBLISH: 'unpublish', ARCHIVE: 'archive' },
  KINDS: ['LEGAL_POLICY', 'ARTICLE', 'PRODUCT_UPDATE', 'CHANGELOG', 'LANDING_PAGE'],
} as const;

/** Host supplies verified session, tenant policy and CSRF protection. */
export function createDocumentHttpHandler(options: { service: DocumentService; authenticate(request: Request): Promise<string | null>; prefix?: string }) {
  return async (request: Request): Promise<Response> => {
    const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
    const actions = DOCUMENT_HTTP.ACTIONS;
    try {
      const actor = await options.authenticate(request); if (!actor) return reply({ error: E.DENIED }, 401);
      const prefix = options.prefix ?? DOCUMENT_HTTP.PREFIX, path = new URL(request.url).pathname;
      if (!path.startsWith(prefix)) return reply({ error: E.MISSING }, 404);
      const parts = path.slice(prefix.length).split('/'), id = decodeURIComponent(parts[0] ?? '');
      if (!id || id.length > 200 || id.includes('/') || id.includes('\\') || [...id].some(character => character.charCodeAt(0) < 32) || parts.length > 3) return reply({ error: DOCUMENT_HTTP.BODY }, 400);
      if (request.method === 'GET') {
        if (parts.length === 2 && parts[1] === actions.HISTORY) return reply(await options.service.history(actor, id));
        if (parts.length === 3 && parts[1] === actions.REVISION) return reply(await options.service.revision(actor, id, Number(parts[2])));
        if (parts.length !== 1) return reply({ error: E.MISSING }, 404);
        const result = await options.service.read(actor, id); return result ? reply(result) : reply({ error: E.MISSING }, 404);
      }
      if (!['POST', 'PUT'].includes(request.method)) return reply({ error: DOCUMENT_HTTP.METHOD }, 405);
      if (parts.length > 2) return reply({ error: E.MISSING }, 404);
      if (request.headers.get(DOCUMENT_HTTP.CONTENT_TYPE)?.split(';')[0]?.trim().toLowerCase() !== DOCUMENT_HTTP.JSON) return reply({ error: DOCUMENT_HTTP.MEDIA }, 415);
      const reader = request.body?.getReader(); if (!reader) return reply({ error: DOCUMENT_HTTP.BODY }, 400);
      const chunks: Uint8Array[] = []; let length = 0;
      while (true) { const chunk = await reader.read(); if (chunk.done) break; length += chunk.value.byteLength; if (length > DOCUMENT_HTTP.MAX_BODY) { await reader.cancel(); return reply({ error: DOCUMENT_STORE_ERRORS.LIMIT }, 413); } chunks.push(chunk.value); }
      const data = new Uint8Array(length); let offset = 0; for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.byteLength; }
      const body = JSON.parse(new TextDecoder().decode(data));
      if (!body || typeof body !== 'object' || Array.isArray(body)) return reply({ error: DOCUMENT_HTTP.BODY }, 400);
      const service = options.service;
      if (parts.length === 1) {
        if (body.document?.id !== id) return reply({ error: DOCUMENT_HTTP.BODY }, 400);
        if (request.method === 'POST') {
          if (!['slug', 'locale', 'title', 'kind'].every(key => typeof body[key] === 'string' && body[key].length > 0 && body[key].length <= 200) || !(DOCUMENT_HTTP.KINDS as readonly string[]).includes(body.kind)) return reply({ error: DOCUMENT_HTTP.BODY }, 400);
          return reply(await service.create(actor, body as Omit<CreateDocumentInput, 'actor'>), 201);
        }
        if (!Number.isSafeInteger(body.expectedRevision) || typeof body.idempotencyKey !== 'string') return reply({ error: DOCUMENT_HTTP.BODY }, 400);
        const result = await service.save(actor, { documentId: id, document: body.document, expectedRevision: body.expectedRevision, idempotencyKey: body.idempotencyKey });
        return reply(result, result.ok ? 200 : result.reason === 'not-found' ? 404 : 409);
      }
      if (request.method !== 'POST') return reply({ error: DOCUMENT_HTTP.METHOD }, 405);
      switch (parts[1]) {
        case actions.RESTORE: {
          if (!Number.isSafeInteger(body.expectedRevision) || typeof body.idempotencyKey !== 'string') return reply({ error: DOCUMENT_HTTP.BODY }, 400);
          const result = await service.restore(actor, id, body.revision, body.expectedRevision, body.idempotencyKey); return reply(result, result.ok ? 200 : result.reason === 'not-found' ? 404 : 409);
        }
        case actions.PUBLISH: return reply(await service.publish(actor, id, body.revision));
        case actions.UNPUBLISH: await service.unpublish(actor, id); return reply({ ok: true });
        case actions.ARCHIVE: await service.archive(actor, id); return reply({ ok: true });
        default: return reply({ error: E.MISSING }, 404);
      }
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      if (code === E.DENIED) return reply({ error: code }, 403);
      if (code === REVISION_ERRORS.CONFLICT || code === DOCUMENT_STORE_ERRORS.IDEMPOTENCY) return reply({ error: code }, 409);
      if (([E.MISSING, HISTORY_ERRORS.MISSING, REVISION_ERRORS.MISSING] as string[]).includes(code)) return reply({ error: E.MISSING }, 404);
      if (code === DOCUMENT_STORE_ERRORS.LIMIT) return reply({ error: code }, 413);
      if (error instanceof SyntaxError || error instanceof URIError || error instanceof InvalidDocumentError || ([DOCUMENT_HTTP.BODY, E.INVALID, DOCUMENT_STORE_ERRORS.INVALID, HISTORY_ERRORS.INVALID] as string[]).includes(code)) return reply({ error: DOCUMENT_HTTP.BODY }, 400);
      return reply({ error: DOCUMENT_HTTP.FAILED }, 500);
    }
  };
}
