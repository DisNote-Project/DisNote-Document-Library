import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorkbookAIHttpHandler } from "../src/ai-http.js";
import { SPREADSHEET_AI_ERRORS, SpreadsheetAIService } from "../src/ai.js";
import { createWorkbook } from "../src/workbook.js";

test("workbook AI HTTP boundary previews, confirms and rejects stale revisions", async () => {
  const workbook = createWorkbook({ id: "sheet", title: "AI Sheet", now: "2026-12-04T00:00:00.000Z" });
  const service = new SpreadsheetAIService({ async generate(input) { return [{ kind: "freeze", sheetId: input.workbook.activeSheetId, rows: 1, columns: 0 }]; } }, { async assert() {} }, () => "2026-12-04T00:00:01.000Z");
  const handler = createWorkbookAIHttpHandler({ service, async authenticate(request) { return request.headers.has("authorization") ? "member" : null; } });
  const unauthorized = await handler(new Request("https://host.test/ai/workbooks/sheet/preview", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ workbook, prompt: "Freeze header" }) }));
  assert.equal(unauthorized.status, 401);
  const previewResponse = await handler(new Request("https://host.test/ai/workbooks/sheet/preview", { method: "POST", headers: { authorization: "Bearer session", "content-type": "application/json" }, body: JSON.stringify({ workbook, prompt: "Freeze header" }) }));
  assert.equal(previewResponse.status, 200);
  const preview = await previewResponse.json();
  assert.equal(preview.workbook.sheets[0].frozenRows, 1);
  const confirmed = await handler(new Request("https://host.test/ai/workbooks/sheet/confirm", { method: "POST", headers: { authorization: "Bearer session", "content-type": "application/json" }, body: JSON.stringify({ current: workbook, preview }) }));
  assert.equal(confirmed.status, 200);
  assert.equal((await confirmed.json()).sheets[0].frozenRows, 1);
  const stale = await handler(new Request("https://host.test/ai/workbooks/sheet/confirm", { method: "POST", headers: { authorization: "Bearer session", "content-type": "application/json" }, body: JSON.stringify({ current: { ...workbook, revision: 2 }, preview }) }));
  assert.equal(stale.status, 409);
});

test("workbook AI HTTP boundary hides invalid provider output as a gateway failure", async () => {
  const workbook = createWorkbook({ id: "sheet", title: "AI Sheet" });
  const service = new SpreadsheetAIService({ async generate() { throw new Error(SPREADSHEET_AI_ERRORS.INVALID_RESPONSE); } }, { async assert() {} });
  const handler = createWorkbookAIHttpHandler({ service, async authenticate() { return "member"; } });
  const response = await handler(new Request("https://host.test/ai/workbooks/sheet/preview", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ workbook, prompt: "Change" }) }));
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { error: "spreadsheet-ai-request-failed" });
});
