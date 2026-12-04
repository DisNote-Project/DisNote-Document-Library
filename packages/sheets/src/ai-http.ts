import { SPREADSHEET_AI_ERRORS, type SpreadsheetAIPreview, type SpreadsheetAIService } from "./ai.js";
import { SPREADSHEET_ERRORS } from "./constants.js";
import type { SpreadsheetWorkbook } from "./model.js";

export const WORKBOOK_AI_HTTP = {
  PREFIX: "/ai/workbooks/",
  PREVIEW: "preview",
  CONFIRM: "confirm",
  JSON: "application/json",
  CONTENT_TYPE: "content-type",
  MAX_BODY_BYTES: 8 * 1024 * 1024,
  INVALID_BODY: "invalid-spreadsheet-ai-request-body",
  METHOD_NOT_ALLOWED: "method-not-allowed",
  NOT_FOUND: "not-found",
  FAILED: "spreadsheet-ai-request-failed",
} as const;

export interface WorkbookAIHttpOptions {
  service: SpreadsheetAIService;
  authenticate(request: Request): Promise<string | null>;
  prefix?: string;
}

/** Mount behind the host's CSRF, session, tenant and rate-limit middleware. */
export function createWorkbookAIHttpHandler(options: WorkbookAIHttpOptions) {
  return async (request: Request): Promise<Response> => {
    const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
    try {
      const actor = await options.authenticate(request);
      if (!actor) return reply({ error: SPREADSHEET_ERRORS.DENIED }, 401);
      const route = parseRoute(new URL(request.url).pathname, options.prefix ?? WORKBOOK_AI_HTTP.PREFIX);
      if (!route) return reply({ error: WORKBOOK_AI_HTTP.NOT_FOUND }, 404);
      if (request.method !== "POST") return reply({ error: WORKBOOK_AI_HTTP.METHOD_NOT_ALLOWED }, 405);
      if (request.headers.get(WORKBOOK_AI_HTTP.CONTENT_TYPE)?.split(";")[0]?.trim().toLowerCase() !== WORKBOOK_AI_HTTP.JSON) {
        return reply({ error: WORKBOOK_AI_HTTP.INVALID_BODY }, 415);
      }
      const body = await readJsonObject(request);
      if (route.action === WORKBOOK_AI_HTTP.PREVIEW) {
        const workbook = objectValue(body.workbook) as unknown as SpreadsheetWorkbook;
        if (workbook.id !== route.id || typeof body.prompt !== "string") return reply({ error: WORKBOOK_AI_HTTP.INVALID_BODY }, 400);
        return reply(await options.service.preview(actor, workbook, body.prompt, request.signal));
      }
      const current = objectValue(body.current) as unknown as SpreadsheetWorkbook;
      if (current.id !== route.id) return reply({ error: WORKBOOK_AI_HTTP.INVALID_BODY }, 400);
      return reply(await options.service.confirm(actor, current, objectValue(body.preview) as unknown as SpreadsheetAIPreview));
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      if (code === SPREADSHEET_ERRORS.DENIED) return reply({ error: code }, 403);
      if (code === SPREADSHEET_AI_ERRORS.STALE) return reply({ error: code }, 409);
      if (code === SPREADSHEET_AI_ERRORS.LIMIT || code === SPREADSHEET_ERRORS.LIMIT_EXCEEDED) return reply({ error: code }, 413);
      if (error instanceof SyntaxError || error instanceof URIError || code === SPREADSHEET_AI_ERRORS.INVALID_PROMPT || code === WORKBOOK_AI_HTTP.INVALID_BODY || Object.values(SPREADSHEET_ERRORS).includes(code as never)) {
        return reply({ error: WORKBOOK_AI_HTTP.INVALID_BODY }, 400);
      }
      return reply({ error: WORKBOOK_AI_HTTP.FAILED }, 502);
    }
  };
}

function parseRoute(path: string, prefix: string): { id: string; action: typeof WORKBOOK_AI_HTTP.PREVIEW | typeof WORKBOOK_AI_HTTP.CONFIRM } | null {
  if (!path.startsWith(prefix)) return null;
  const parts = path.slice(prefix.length).split("/");
  if (parts.length !== 2 || ![WORKBOOK_AI_HTTP.PREVIEW, WORKBOOK_AI_HTTP.CONFIRM].includes(parts[1] as never)) return null;
  const id = decodeURIComponent(parts[0] ?? "");
  if (!id || id.length > 200 || id.includes("/") || id.includes("\\") || [...id].some(character => character.charCodeAt(0) < 32)) return null;
  return { id, action: parts[1] as typeof WORKBOOK_AI_HTTP.PREVIEW | typeof WORKBOOK_AI_HTTP.CONFIRM };
}

async function readJsonObject(request: Request): Promise<Record<string, unknown>> {
  const reader = request.body?.getReader();
  if (!reader) throw new Error(WORKBOOK_AI_HTTP.INVALID_BODY);
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    length += chunk.value.byteLength;
    if (length > WORKBOOK_AI_HTTP.MAX_BODY_BYTES) {
      await reader.cancel();
      throw new Error(SPREADSHEET_AI_ERRORS.LIMIT);
    }
    chunks.push(chunk.value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return objectValue(JSON.parse(new TextDecoder().decode(bytes)));
}

function objectValue(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(WORKBOOK_AI_HTTP.INVALID_BODY);
  return value as Record<string, unknown>;
}
