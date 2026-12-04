import { SPREADSHEET_ERRORS } from "./constants.js";
import type { SpreadsheetWorkbook } from "./model.js";
import type { WorkbookService } from "./service.js";
import type { WorkbookTransport } from "./session.js";
import type { SaveWorkbookResult } from "./persistence.js";

export const WORKBOOK_HTTP = { PREFIX: "/workbooks/", HISTORY: "/history", RESTORE: "/restore", CONTENT_TYPE: "content-type", JSON: "application/json", MAX_BODY_BYTES: 8 * 1024 * 1024 } as const;
/** Mount behind the host router. authenticate must return a trusted session subject, never a body/header actor. */
export function createWorkbookHttpHandler(options: { service: WorkbookService; authenticate(request: Request): Promise<string | null>; prefix?: string }) {
  return async (request: Request): Promise<Response> => {
    const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
    try {
      const actor = await options.authenticate(request); if (!actor) return reply({ error: SPREADSHEET_ERRORS.DENIED }, 401);
      const path = new URL(request.url).pathname, prefix = options.prefix ?? WORKBOOK_HTTP.PREFIX;
      if (!path.startsWith(prefix)) return reply({ error: "not-found" }, 404);
      const parts = path.slice(prefix.length).split("/"), id = decodeURIComponent(parts[0] ?? "");
      if (!id || id.length > 200 || id.includes('/') || id.includes('\\') || [...id].some(character => character.charCodeAt(0) < 32) || parts.length > 2) return reply({ error: SPREADSHEET_ERRORS.INVALID_WORKBOOK }, 400);
      if (request.method === "GET") {
        if (parts[1] === "history") return reply(await options.service.history(actor, id));
        if (parts.length !== 1) return reply({ error: "not-found" }, 404);
        const workbook = await options.service.read(actor, id); return workbook ? reply(workbook) : reply({ error: "not-found" }, 404);
      }
      if (!["POST", "PUT"].includes(request.method)) return reply({ error: "method-not-allowed" }, 405);
      if (request.headers.get(WORKBOOK_HTTP.CONTENT_TYPE)?.split(';')[0]?.trim().toLowerCase() !== WORKBOOK_HTTP.JSON) return reply({ error: "unsupported-media-type" }, 415);
      const reader = request.body?.getReader(); if (!reader) return reply({ error: "invalid-body" }, 400);
      let length = 0; const chunks: Uint8Array[] = [];
      while (true) { const item = await reader.read(); if (item.done) break; length += item.value.byteLength; if (length > WORKBOOK_HTTP.MAX_BODY_BYTES) { await reader.cancel(); return reply({ error: SPREADSHEET_ERRORS.LIMIT_EXCEEDED }, 413); } chunks.push(item.value); }
      const bytes = new Uint8Array(length); let offset = 0; for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
      const body = JSON.parse(new TextDecoder().decode(bytes));
      if (!body || typeof body !== "object" || Array.isArray(body)) return reply({ error: "invalid-body" }, 400);
      if (parts[1] === "restore" && request.method === "POST") {
        if (!Number.isInteger(body.revision) || !Number.isInteger(body.expectedRevision) || typeof body.idempotencyKey !== "string") return reply({ error: "invalid-body" }, 400);
        const result = await options.service.restore(actor, id, body.revision, body.expectedRevision, body.idempotencyKey); return reply(result, result.ok ? 200 : 409);
      }
      if (parts.length !== 1 || body.workbook?.id !== id) return reply({ error: SPREADSHEET_ERRORS.INVALID_WORKBOOK }, 400);
      if (request.method === "POST") { const result = await options.service.create(actor, body.workbook); return reply(result, result.ok ? 201 : 409); }
      if (!Number.isInteger(body.expectedRevision) || typeof body.idempotencyKey !== "string") return reply({ error: "invalid-body" }, 400);
      const result = await options.service.save(actor, body); return reply(result, result.ok ? 200 : result.reason === "not-found" ? 404 : 409);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (message === SPREADSHEET_ERRORS.DENIED) return reply({ error: message }, 403);
      if (message === SPREADSHEET_ERRORS.IDEMPOTENCY_CONFLICT) return reply({ error: message }, 409);
      if (message === SPREADSHEET_ERRORS.HISTORY_NOT_FOUND) return reply({ error: message }, 404);
      if (error instanceof SyntaxError || error instanceof URIError || Object.values(SPREADSHEET_ERRORS).some(code => message.startsWith(code))) return reply({ error: SPREADSHEET_ERRORS.INVALID_WORKBOOK }, 400);
      return reply({ error: "spreadsheet-request-failed" }, 500);
    }
  };
}

export function createWorkbookHttpTransport(url: string, fetcher: typeof fetch = fetch): WorkbookTransport {
  return {
    async history() { const response = await fetcher(`${url}${WORKBOOK_HTTP.HISTORY}`, { credentials: "same-origin", cache: "no-store" }); if (!response.ok) throw new Error("spreadsheet-request-failed"); return response.json() as Promise<SpreadsheetWorkbook[]>; },
    async restore(input) { const response = await fetcher(`${url}${WORKBOOK_HTTP.RESTORE}`, { method: "POST", credentials: "same-origin", headers: { [WORKBOOK_HTTP.CONTENT_TYPE]: WORKBOOK_HTTP.JSON }, body: JSON.stringify(input) }); const body = await response.json() as SaveWorkbookResult; if (!response.ok && !(response.status === 409 && body.ok === false && body.reason === "revision-conflict")) throw new Error("spreadsheet-request-failed"); return body; },
    async read() { const response = await fetcher(url, { credentials: "same-origin", cache: "no-store" }); if (response.status === 404) return null; if (!response.ok) throw new Error("spreadsheet-request-failed"); return response.json() as Promise<SpreadsheetWorkbook>; },
    async save(input) { const response = await fetcher(url, { method: "PUT", credentials: "same-origin", headers: { [WORKBOOK_HTTP.CONTENT_TYPE]: WORKBOOK_HTTP.JSON }, body: JSON.stringify(input) }); const body = await response.json() as SaveWorkbookResult; if (!response.ok && !(response.status === 409 && body.ok === false && body.reason === "revision-conflict")) throw new Error("spreadsheet-request-failed"); return body; },
  };
}
