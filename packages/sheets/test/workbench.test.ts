import test from "node:test";
import assert from "node:assert/strict";
import { unzipSync, zipSync, strFromU8 } from "fflate";
import { applyWorkbookCommands, assertDataValidation, assertWorkbook, cloneWorksheet, createWorkbook, evaluateCell, evaluateFormula, exportXlsx, findWorkbook, importXlsx, InMemoryWorkbookStateRepository, moveWorksheet, pivotMatrix, replaceWorkbook, RevisionWorkbookRepository, saveNamedRange, saveValidation, setCell, setWorksheetHidden, updateWorksheet, WorkbookService, workbookPrintHtml } from "../src/index.js";
import { createSampleWorkbook } from "../src/samples.js";
import { copyCellsPayload, pasteCellsPayload } from "../src/clipboard.js";
import { mappedDimensionLayout } from "../src/react/layout.js";

test("sample model exposes live named formulas, criteria formulas, saved chart and two-axis pivot", () => {
  const workbook = createSampleWorkbook("sample", "en"); assertWorkbook(workbook); assertDataValidation(workbook);
  assert.equal(evaluateCell(workbook, "sales", "E9").value, 9305);
  assert.equal(evaluateFormula(workbook, "sales", '=SUMIFS(Revenue,B2:B7,"North")').value, 3880);
  assert.equal(evaluateFormula(workbook, "sales", '=COUNTIFS(B2:B7,"South",C2:C7,">10")').value, 2);
  assert.equal(evaluateFormula(workbook, "sales", '=MAXIFS(Revenue,B2:B7,"North")').value, 1600);
  assert.equal(evaluateFormula(workbook, "sales", "=LOG10(1E3) ").value, 3);
  const pivot = pivotMatrix(workbook, "sales", { ...workbook.sheets[0]!.analyses![1]!, columnColumn: 1 }); assert.deepEqual(pivot.columns, ["Alpha", "Beta", "Gamma"]); assert.deepEqual(pivot.rows[0], { label: "North", values: [1200, 1080, 1600] });
});

test("validation rejects invalid atomic mutations and service bypass attempts", async () => {
  const workbook = createSampleWorkbook("sample", "en");
  assert.throws(() => applyWorkbookCommands(workbook, [{ kind: "cells", sheetId: "sales", cells: { C2: { value: -1 } } }]), /data-validation/u);
  const service = new WorkbookService(new RevisionWorkbookRepository(new InMemoryWorkbookStateRepository()), { async assert() {} }); await service.create("owner", workbook);
  const bad = structuredClone(workbook); bad.sheets[0]!.cells.B2 = { value: "Forbidden" };
  await assert.rejects(service.save("owner", { workbook: bad, expectedRevision: 1, idempotencyKey: "bad" }), /data-validation/u);
  const strict = saveValidation(workbook, "budget", { id: "date", kind: "date", range: { start: "F1", end: "F1" }, minimum: "2026-01-01" });
  assert.throws(() => setCell(strict, "budget", "F1", { value: "2026-02-31" }) && assertDataValidation(setCell(strict, "budget", "F1", { value: "2026-02-31" })), /data-validation/u);
});

test("protected cells and protection removal require server manage permission", async () => {
  const initial = createWorkbook({ id: "protected", title: "Protected" }); const workbook = updateWorksheet(initial, initial.activeSheetId, sheet => { sheet.cells.A1 = { value: 10 }; sheet.protection = { enabled: true, ranges: [{ start: "A1", end: "A1" }] }; });
  const service = new WorkbookService(new RevisionWorkbookRepository(new InMemoryWorkbookStateRepository()), { async assert(actor, _id, action) { if (action === "manage" && actor !== "owner") throw new Error("spreadsheet-access-denied"); } }); await service.create("owner", workbook);
  assert.throws(() => applyWorkbookCommands(workbook, [{ kind: "clear", sheetId: workbook.activeSheetId, range: { start: "A1", end: "A1" } }]), /protected-range/u);
  const bypass = structuredClone(workbook); bypass.sheets[0]!.protection!.enabled = false; bypass.sheets[0]!.cells.A1!.value = 50;
  await assert.rejects(service.save("member", { workbook: bypass, expectedRevision: 1, idempotencyKey: "bypass" }), /access-denied/u);
  assert.equal((await service.save("owner", { workbook: bypass, expectedRevision: 1, idempotencyKey: "owner" })).ok, true);
});

test("find/replace, sheet duplication/reorder/hiding and names remain immutable", () => {
  let workbook = createSampleWorkbook("sample", "en"), before = JSON.stringify(workbook);
  assert.equal(findWorkbook(workbook, { query: "Alpha", sheetId: "sales", entireCell: true }).length, 2);
  workbook = replaceWorkbook(workbook, { query: "Alpha", entireCell: true, sheetId: "sales" }, "Delta"); assert.equal(workbook.sheets[0]!.cells.A2?.value, "Delta");
  assert.notEqual(JSON.stringify(workbook), before); workbook = cloneWorksheet(workbook, "sales", "copy", "Sales copy"); assert.equal(workbook.activeSheetId, "copy");
  workbook = moveWorksheet(workbook, "copy", -1); assert.equal(workbook.sheets[0]!.id, "copy"); workbook = setWorksheetHidden(workbook, "copy", true); assert.notEqual(workbook.activeSheetId, "copy");
  assert.throws(() => saveNamedRange(workbook, { name: "A1", sheetId: "sales", range: { start: "A1", end: "A1" } }), /invalid-name/u);
  before = JSON.stringify(workbook); assert.throws(() => replaceWorkbook(workbook, { query: "North", sheetId: "sales" }, "Unknown"), /data-validation/u); assert.equal(JSON.stringify(workbook), before);
});

test("XLSX includes native charts, pivot caches, named ranges, validation and canonical round-trip", () => {
  const workbook = createSampleWorkbook("native", "en"), result = exportXlsx(workbook), files = unzipSync(result.bytes);
  assert.ok(files["xl/charts/chart1.xml"]); assert.ok(files["xl/pivotTables/pivotTable1.xml"]); assert.ok(files["xl/pivotCache/pivotCacheRecords1.xml"]);
  assert.match(strFromU8(files["xl/workbook.xml"]!), /<definedName name="Revenue">/u); assert.match(strFromU8(files["xl/worksheets/sheet1.xml"]!), /<dataValidations count="2">/u);
  assert.deepEqual(importXlsx(result.bytes).workbook, workbook);
  delete files["customXml/disnote-workbook.xml"]; const external = importXlsx(zipSync(files)); assert.equal(external.workbook.namedRanges?.length, 2); assert.equal(external.workbook.sheets[0]!.validations?.length, 2); assert.equal(evaluateCell(external.workbook, external.workbook.sheets[0]!.id, "E9").value, 9305);
});

test("native XLSX protection and extended formatting do not depend on the embedded snapshot", () => {
  let workbook = createWorkbook({ id: "styles", title: "Styles" }); workbook = updateWorksheet(workbook, workbook.activeSheetId, sheet => { sheet.cells.A1 = { value: "<script>bad</script>", style: { fontSize: 18, fontFamily: "Arial", border: { style: "thin", color: "#112233" } } }; sheet.protection = { enabled: true, ranges: [{ start: "A1", end: "B3" }] }; });
  const files = unzipSync(exportXlsx(workbook).bytes); delete files["customXml/disnote-workbook.xml"]; const imported = importXlsx(zipSync(files));
  assert.deepEqual(imported.workbook.sheets[0]!.protection?.ranges, [{ start: "A1", end: "B3" }]); assert.equal(imported.workbook.sheets[0]!.cells.A1?.style?.fontSize, 18); assert.equal(imported.workbook.sheets[0]!.cells.A1?.style?.border?.color, "#112233");
  const html = workbookPrintHtml(workbook, workbook.activeSheetId); assert.ok(html.includes("&lt;script&gt;")); assert.ok(!html.includes("<script>"));
});

test("structured clipboard preserves styles, translates formulas and moves cells atomically", () => {
  let workbook = createWorkbook({ id: "clipboard", title: "Clipboard" }); const sheetId = workbook.activeSheetId;
  workbook = setCell(workbook, sheetId, "A1", { value: 10 }); workbook = setCell(workbook, sheetId, "B1", { formula: "=A1+$A$1", style: { bold: true } });
  const copied = copyCellsPayload(workbook, sheetId, { start: "B1", end: "B1" }); workbook = applyWorkbookCommands(workbook, pasteCellsPayload(workbook, sheetId, "B2", copied));
  assert.equal(workbook.sheets[0]!.cells.B2?.formula, "=A2+$A$1"); assert.equal(workbook.sheets[0]!.cells.B2?.style?.bold, true);
  const cut = copyCellsPayload(workbook, sheetId, { start: "B1", end: "B1" }, true), revision = workbook.revision;
  workbook = setCell(workbook, sheetId, "D1", { formula: "=B1+5" }); const currentRevision = workbook.revision;
  const moved = applyWorkbookCommands(workbook, pasteCellsPayload(workbook, sheetId, "C1", cut)); assert.equal(moved.revision, currentRevision + 1); assert.equal(moved.sheets[0]!.cells.B1, undefined); assert.equal(moved.sheets[0]!.cells.C1?.formula, "=A1+$A$1"); assert.equal(evaluateCell(moved, sheetId, "D1").value, 25); assert.ok(currentRevision > revision);
  const modified = setCell(workbook, sheetId, "B1", { value: 99 }); assert.throws(() => pasteCellsPayload(modified, sheetId, "C1", cut), /revision-conflict/u);
});

test("filtered row mapping collapses hidden gaps and unprivileged writers cannot remove validation", async () => {
  const layout = mappedDimensionLayout([1, 3, 90], 32); assert.equal(layout.offset(90), 64); assert.deepEqual(layout.window(2, 5), [3, 90]); assert.equal(layout.at(65), 90);
  const workbook = createSampleWorkbook("sample", "en"), service = new WorkbookService(new RevisionWorkbookRepository(new InMemoryWorkbookStateRepository()), { async assert(actor, _id, action) { if (action === "manage" && actor !== "owner") throw new Error("spreadsheet-access-denied"); } });
  await service.create("owner", workbook); const bypass = structuredClone(workbook); bypass.sheets[0]!.validations = []; bypass.sheets[0]!.cells.C2 = { value: -100 };
  await assert.rejects(service.save("member", { workbook: bypass, expectedRevision: 1, idempotencyKey: "bad" }), /access-denied/u);
});
