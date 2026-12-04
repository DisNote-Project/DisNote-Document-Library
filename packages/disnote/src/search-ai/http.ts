import type { DisNoteDocument } from "../core/index.js";
import { AI_CLIENT_ERRORS } from "./client.js";
import { AI_ERRORS, type DocumentAIPreview, type DocumentAIService } from "./provider.js";

export const DOCUMENT_AI_HTTP = {
  PREFIX: "/ai/documents/",
  PREVIEW: "preview",
  CONFIRM: "confirm",
  CONTENT_TYPE: "content-type",
  JSON: "application/json",
  MAX_BODY_BYTES: 8 * 1024 * 1024,
  INVALID_BODY: "invalid-ai-request-body",
  METHOD_NOT_ALLOWED: "method-not-allowed",
  NOT_FOUND: "not-found",
  FAILED: "ai-request-failed",
} as const;

export interface DocumentAIHttpOptions {
  service: DocumentAIService;
  authenticate(request: Request): Promise<string | null>;
  prefix?: string;
}

/** Mount behind the host's CSRF, session, tenant and rate-limit middleware. */
export function createDocumentAIHttpHandler(options: DocumentAIHttpOptions) {
  return async (request: Request): Promise<Response> => {
    const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
    try {
      const actor = await options.authenticate(request);
      if (!actor) return reply({ error: AI_ERRORS.DENIED }, 401);
      const route = parseRoute(new URL(request.url).pathname, options.prefix ?? DOCUMENT_AI_HTTP.PREFIX);
      if (!route) return reply({ error: DOCUMENT_AI_HTTP.NOT_FOUND }, 404);
      if (request.method !== "POST") return reply({ error: DOCUMENT_AI_HTTP.METHOD_NOT_ALLOWED }, 405);
      if (request.headers.get(DOCUMENT_AI_HTTP.CONTENT_TYPE)?.split(";")[0]?.trim().toLowerCase() !== DOCUMENT_AI_HTTP.JSON) {
        return reply({ error: DOCUMENT_AI_HTTP.INVALID_BODY }, 415);
      }
      const body = await readJsonObject(request);
      if (route.action === DOCUMENT_AI_HTTP.PREVIEW) {
        const document = objectValue(body.document) as unknown as DisNoteDocument;
        const context = Array.isArray(body.context) ? body.context as unknown as DisNoteDocument[] : [];
        if (document.id !== route.id || typeof body.prompt !== "string") return reply({ error: DOCUMENT_AI_HTTP.INVALID_BODY }, 400);
        return reply(await options.service.preview(actor, document, body.prompt, context, request.signal));
      }
      const current = objectValue(body.current) as unknown as DisNoteDocument;
      if (current.id !== route.id) return reply({ error: DOCUMENT_AI_HTTP.INVALID_BODY }, 400);
      return reply(await options.service.confirm(actor, current, objectValue(body.preview) as unknown as DocumentAIPreview));
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      if (code === AI_ERRORS.DENIED) return reply({ error: code }, 403);
      if (code === AI_ERRORS.STALE) return reply({ error: code }, 409);
      if ([AI_ERRORS.INVALID, AI_ERRORS.PROMPT, DOCUMENT_AI_HTTP.INVALID_BODY].includes(code as never) || error instanceof SyntaxError || error instanceof URIError) {
        return reply({ error: DOCUMENT_AI_HTTP.INVALID_BODY }, 400);
      }
      if (code === AI_CLIENT_ERRORS.LIMIT) return reply({ error: code }, 413);
      if (code === AI_CLIENT_ERRORS.ABORTED) return reply({ error: code }, 408);
      return reply({ error: DOCUMENT_AI_HTTP.FAILED }, 502);
    }
  };
}

function parseRoute(path: string, prefix: string): { id: string; action: typeof DOCUMENT_AI_HTTP.PREVIEW | typeof DOCUMENT_AI_HTTP.CONFIRM } | null {
  if (!path.startsWith(prefix)) return null;
  const parts = path.slice(prefix.length).split("/");
  if (parts.length !== 2 || ![DOCUMENT_AI_HTTP.PREVIEW, DOCUMENT_AI_HTTP.CONFIRM].includes(parts[1] as never)) return null;
  const id = decodeURIComponent(parts[0] ?? "");
  if (!id || id.length > 200 || id.includes("/") || id.includes("\\") || [...id].some(character => character.charCodeAt(0) < 32)) return null;
  return { id, action: parts[1] as typeof DOCUMENT_AI_HTTP.PREVIEW | typeof DOCUMENT_AI_HTTP.CONFIRM };
}

async function readJsonObject(request: Request): Promise<Record<string, unknown>> {
  const reader = request.body?.getReader();
  if (!reader) throw new Error(DOCUMENT_AI_HTTP.INVALID_BODY);
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    length += chunk.value.byteLength;
    if (length > DOCUMENT_AI_HTTP.MAX_BODY_BYTES) {
      await reader.cancel();
      throw new Error(AI_CLIENT_ERRORS.LIMIT);
    }
    chunks.push(chunk.value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return objectValue(JSON.parse(new TextDecoder().decode(bytes)));
}

function objectValue(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(DOCUMENT_AI_HTTP.INVALID_BODY);
  return value as Record<string, unknown>;
}
