import { test } from "node:test";
import assert from "node:assert/strict";
import { createSpreadsheetAIProvider, SpreadsheetAIService } from "../src/ai.js";
import { createWorkbook, setCell } from "../src/workbook.js";

test("spreadsheet AI previews atomic commands and confirms only against the same revision", async () => {
  let workbook = createWorkbook({ id: "ai-sheet", title: "AI Sheet", now: "2026-12-03T00:00:00.000Z" });
  const sheetId = workbook.activeSheetId;
  workbook = setCell(workbook, sheetId, "A1", { value: 10 }, { now: "2026-12-03T00:00:01.000Z" });
  let calls = 0;
  const service = new SpreadsheetAIService({ async generate() { calls++; return [{ kind: "cells", sheetId, cells: { A2: { formula: "=A1*2" } } }]; } }, { async assert(_actor, id, action) { assert.equal(id, "ai-sheet"); assert.equal(action, "write"); } }, () => "2026-12-03T00:00:02.000Z");
  const preview = await service.preview("member", workbook, "Double A1");
  assert.equal(preview.workbook.sheets[0]?.cells.A2?.formula, "=A1*2");
  assert.equal(workbook.sheets[0]?.cells.A2, undefined);
  const confirmed = await service.confirm("member", workbook, preview);
  assert.equal(confirmed.sheets[0]?.cells.A2?.formula, "=A1*2");
  await assert.rejects(service.confirm("member", { ...workbook, revision: workbook.revision + 1 }, preview), /preview-stale/);
  assert.equal(calls, 1);
});

test("spreadsheet AI authorizes before provider access and rejects unsafe output", async () => {
  const workbook = createWorkbook({ id: "sheet", title: "Sheet" });
  let calls = 0;
  const denied = new SpreadsheetAIService({ async generate() { calls++; return []; } }, { async assert() { throw new Error("denied"); } });
  await assert.rejects(denied.preview("outsider", workbook, "change"), /denied/);
  assert.equal(calls, 0);
  const provider = createSpreadsheetAIProvider({ async complete() { return { text: "not-json" }; } });
  await assert.rejects(provider.generate({ prompt: "change", workbook }), /invalid-response/);
});

test("spreadsheet AI completion adapter accepts provider-neutral JSON commands", async () => {
  const workbook = createWorkbook({ id: "sheet", title: "Sheet" });
  let requestedJson = false;
  const provider = createSpreadsheetAIProvider({ async complete(input) { requestedJson = input.responseFormat === "json"; return { text: `\`\`\`json\n{"commands":[{"kind":"freeze","sheetId":"${workbook.activeSheetId}","rows":1,"columns":1}]}\n\`\`\`` }; } });
  const commands = await provider.generate({ prompt: "freeze headers", workbook });
  assert.equal(requestedJson, true);
  assert.equal(commands[0]?.kind, "freeze");
});
