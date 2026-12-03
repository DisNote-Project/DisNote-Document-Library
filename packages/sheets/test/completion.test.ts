import assert from "node:assert/strict";
import test from "node:test";
import { dimensionLayout } from "../src/react/layout.js";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { addSheet, applyWorkbookCommands, copyRange, createWorkbook, createWorksheet, evaluateCell, evaluateFormula, exportXlsx, importXlsx, InMemoryWorkbookStateRepository, mergeWorkbooks, pasteRange, pivotWorkbook, renameSheet, RevisionWorkbookRepository, setCell, translateFormula, WorkbookService, WorkbookSession, createWorkbookHttpHandler, validateWorkbook } from "../src/index.js";

const NOW = "2026-12-02T12:00:00.000Z";
const initial = () => createWorkbook({ id: "book", title: "Book", now: NOW });
const changed = (book: ReturnType<typeof initial>, address: string, value: number) => setCell(book, book.activeSheetId, address, { value }, { now: NOW });

test("fill and structural edits preserve anchors, cross-sheet references, literals and atomic rollback", () => {
  let book = initial(); const id = book.activeSheetId;
  book = setCell(book, id, "B1", { formula: '=A1+$A$1+LEN("A1")' }, { now: NOW });
  assert.equal(translateFormula(book.sheets[0]!.cells.B1!.formula!, 1, 1), '=B2+$A$1+LEN("A1")');
  book = applyWorkbookCommands(book, [{ kind: "fill", sheetId: id, source: { start: "B1", end: "B1" }, target: { start: "B2", end: "B3" } }], { now: NOW });
  assert.equal(book.sheets[0]!.cells.B3?.formula, '=A3+$A$1+LEN("A1")');
  book = addSheet(book, createWorksheet({ id: "other", name: "Other" }));
  book = setCell(book, "other", "A1", { formula: "='Sheet 1'!B3" });
  book = applyWorkbookCommands(book, [{ kind: "structure", sheetId: id, axis: "row", index: 2, count: 2 }]);
  assert.equal(book.sheets[1]!.cells.A1?.formula, "='Sheet 1'!B5");
  book = renameSheet(book, id, "O'Brien"); assert.equal(book.sheets[1]!.cells.A1?.formula, "='O''Brien'!B5");
  const before = JSON.stringify(book);
  assert.throws(() => applyWorkbookCommands(book, [{ kind: "cells", sheetId: id, cells: { A1: { value: 100 } } }, { kind: "structure", sheetId: id, axis: "column", index: 0, count: 1 }]));
  assert.equal(JSON.stringify(book), before);
  book = applyWorkbookCommands(book, [{ kind: "structure", sheetId: id, axis: "row", index: 5, count: 1, remove: true }]);
  assert.equal(evaluateCell(book, "other", "A1").error, "#REF!");
});

test("clipboard preserves quoted multiline Unicode values and translates pasted input into typed cells", () => {
  let book = initial(); const id = book.activeSheetId;
  book = applyWorkbookCommands(book, [pasteRange(id, "A1", '"Việt Nam\nHà Nội"\t10\r\n=SUM(B1,2)\ttrue')]);
  assert.equal(book.sheets[0]!.cells.A1?.value, "Việt Nam\nHà Nội");
  assert.equal(evaluateCell(book, id, "A2").value, 12);
  assert.equal(book.sheets[0]!.cells.B2?.value, true);
  assert.match(copyRange(book, id, { start: "A1", end: "B2" }), /"Việt Nam\nHà Nội"\t10/u);
});

test("lookup, criteria, date, text and error-handling formulas recalculate over two-dimensional ranges", () => {
  let book = initial(); const id = book.activeSheetId;
  book = applyWorkbookCommands(book, [pasteRange(id, "A1", "Alpha\t10\nBeta\t20\nAlpha\t30")]);
  for (const [formula, expected] of [
    ['=SUMIF(A1:A3,"Alpha",B1:B3)', 40], ['=COUNTIF(B1:B3,">=20")', 2], ['=AVERAGEIF(A1:A3,"Alpha",B1:B3)', 20],
    ['=VLOOKUP("Beta",A1:B3,2,FALSE)', 20], ['=INDEX(A1:B3,3,2)', 30], ['=MATCH("Beta",A1:A3,0)', 2], ['=XLOOKUP("Alpha",A1:A3,B1:B3)', 10],
    ['=IFERROR(1/0,"fallback")', "fallback"], ['=ISERROR(1/0)', true], ['=YEAR(DATE(2026,12,2))', 2026], ['=TRIM(UPPER(" hello  world "))', "HELLO WORLD"], ['=MOD(-3,2)', 1],
  ] as const) assert.deepEqual(evaluateFormula(book, id, formula), { value: expected }, formula);
  assert.equal(evaluateFormula(book, id, '=VLOOKUP("missing",A1:B3,2,FALSE)').error, "#N/A");
  assert.equal(evaluateFormula(book, id, "=SQRT(-1)").error, "#NUM!");
  assert.deepEqual(pivotWorkbook(book, id, { range: { start: "A1", end: "B3" }, rowColumn: 1, valueColumn: 2, aggregate: "sum" }), [{ label: "Alpha", value: 40, count: 2 }, { label: "Beta", value: 20, count: 1 }]);
});

test("external-style XLSX semantic import retains supported formatting without the canonical snapshot", () => {
  let book = initial(); book = setCell(book, book.activeSheetId, "A1", { value: 0.25, style: { bold: true, italic: true, underline: true, textColor: "#AA2233", fillColor: "#11AA99", numberFormat: "0.00%", wrap: true, horizontalAlign: "right" } });
  const files = unzipSync(exportXlsx(book).bytes); delete files["customXml/disnote-workbook.xml"];
  assert.match(strFromU8(files["xl/worksheets/sheet1.xml"]!), /s="1"/u);
  const imported = importXlsx(zipSync(files));
  assert.equal(imported.source, "xlsx");
  assert.deepEqual(imported.workbook.sheets[0]!.cells.A1?.style, { bold: true, italic: true, underline: true, textColor: "#AA2233", fillColor: "#11AA99", horizontalAlign: "right", verticalAlign: "bottom", wrap: true, numberFormat: "0.00%" });
  files["xl/worksheets/sheet1.xml"] = strToU8(strFromU8(files["xl/worksheets/sheet1.xml"]!).replace('s="1"', 's="0"'));
  assert.ok(importXlsx(zipSync(files)).workbook.sheets[0]!.cells.A1?.value === 0.25);
});

test("authorized service enforces revocation on each operation, immutable history and idempotency payload identity", async () => {
  const repository = new RevisionWorkbookRepository(new InMemoryWorkbookStateRepository()); let allowed = true, events = 0;
  const service = new WorkbookService(repository, { async assert(actor) { if (actor !== "owner" || !allowed) throw new Error("spreadsheet-access-denied"); } }, { async publish() { events += 1; } });
  await service.create("owner", initial()); const book = (await service.read("owner", "book"))!;
  const input = { workbook: changed(book, "A1", 10), expectedRevision: 1, idempotencyKey: "__proto__" };
  assert.equal((await service.save("owner", input)).ok, true);
  const retry = await service.save("owner", input); assert.ok(retry.ok && retry.idempotent);
  await assert.rejects(service.save("owner", { ...input, workbook: changed(book, "A1", 11) }), /idempotency-conflict/u);
  const history = await service.history("owner", "book"); assert.equal(history.length, 2); history[0]!.title = "mutated";
  assert.equal((await service.history("owner", "book"))[0]!.title, "Book");
  const restored = await service.restore("owner", "book", 1, 2, "restore"); assert.ok(restored.ok && restored.workbook.revision === 3); assert.equal(events, 3);
  allowed = false;
  await assert.rejects(service.save("owner", input), /access-denied/u); await assert.rejects(service.read("owner", "book"), /access-denied/u); await assert.rejects(service.history("owner", "book"), /access-denied/u);
});

test("HTTP boundary uses authenticated identity, validates path/body, and never exposes internal failures", async () => {
  const service = new WorkbookService(new RevisionWorkbookRepository(new InMemoryWorkbookStateRepository()), { async assert(actor) { if (actor !== "owner") throw new Error("spreadsheet-access-denied"); } });
  const handler = createWorkbookHttpHandler({ service, async authenticate(request) { return request.headers.get("test-session"); } });
  const request = (method: string, body?: unknown, actor = "owner", path = "book") => new Request(`https://local.test/workbooks/${path}`, { method, headers: { "test-session": actor, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  assert.equal((await handler(request("POST", { workbook: initial(), actor: "other" }))).status, 201);
  assert.equal((await handler(request("GET", undefined, "other"))).status, 403);
  assert.equal((await handler(request("GET", undefined, ""))).status, 401);
  assert.equal((await handler(request("PUT", { workbook: { id: "wrong" }, expectedRevision: 1, idempotencyKey: "one" }))).status, 400);
  assert.equal((await handler(request("PUT", { workbook: { id: "book" }, expectedRevision: 1, idempotencyKey: "one" }))).status, 400);
  const read = await handler(request("GET")); assert.equal(read.status, 200); assert.equal((await read.json()).metadata.createdBy, "owner");
  const history = await handler(request("GET", undefined, "owner", "book/history")); assert.equal((await history.json()).length, 1);
});

test("sessions merge disjoint edits, retain competing drafts, and retry unknown commits with the same receipt", async () => {
  const repository = new RevisionWorkbookRepository(new InMemoryWorkbookStateRepository()); await repository.create(initial());
  const transport = { read: () => repository.get("book"), save: (input: Parameters<typeof repository.save>[0]) => repository.save(input) };
  const a = new WorkbookSession(initial(), transport, () => "a"), b = new WorkbookSession(initial(), transport, () => "b");
  a.edit(changed(initial(), "A1", 10)); b.edit(changed(initial(), "B1", 20)); await a.save(); await b.save();
  assert.equal(b.getSnapshot().status, "dirty"); await b.save(); assert.equal((await repository.get("book"))!.sheets[0]!.cells.A1?.value, 10); assert.equal((await repository.get("book"))!.sheets[0]!.cells.B1?.value, 20);
  const base = (await repository.get("book"))!, local = changed(base, "A1", 30), remote = changed(base, "A1", 40);
  assert.ok(mergeWorkbooks(base, local, remote).conflicts.length > 0);
  const c = new WorkbookSession(base, transport, () => "c"); c.edit(local); await repository.save({ workbook: remote, expectedRevision: base.revision, idempotencyKey: "remote" }); await c.save();
  assert.equal(c.getSnapshot().status, "conflict"); assert.equal(c.getSnapshot().workbook.sheets[0]!.cells.A1?.value, 30);
  let attempts = 0, key = ""; const start = (await repository.get("book"))!;
  const d = new WorkbookSession(start, { ...transport, async save(input) { if (!key) key = input.idempotencyKey; assert.equal(input.idempotencyKey, key); const result = await transport.save(input); if (++attempts === 1) throw new Error("response-lost"); return result; } });
  d.edit(changed(start, "C1", 99)); await d.save(); assert.equal(d.getSnapshot().status, "error"); await d.save(); assert.equal(d.getSnapshot().status, "saved"); assert.equal((await repository.get("book"))!.revision, start.revision + 1);
});

test("malformed untyped styles, frozen panes and nonfinite cells are rejected", () => {
  const book = initial();
  for (const value of [null, {}, { ...book, sheets: [null] }, { ...book, sheets: [{ ...book.sheets[0], cells: { A1: { formula: 42 } } }] }]) assert.equal(validateWorkbook(value as typeof book).ok, false);
  assert.throws(() => applyWorkbookCommands(book, [{ kind: "freeze", sheetId: book.activeSheetId, rows: -1, columns: 0 }]));
  assert.throws(() => setCell(book, book.activeSheetId, "A1", { value: Infinity }));
  assert.throws(() => setCell(book, book.activeSheetId, "A1", { style: { fillColor: "url(evil)" } }));
});

test("notes and calculated values are native XLSX parts and any related edit invalidates the embedded snapshot", () => {
  let book = initial(); book = setCell(book, book.activeSheetId, "A1", { value: 20, note: "Review <this> & confirm" }); book = setCell(book, book.activeSheetId, "B1", { formula: "=A1*2" });
  const files = unzipSync(exportXlsx(book).bytes);
  assert.match(strFromU8(files["xl/worksheets/sheet1.xml"]!), /<f>A1\*2<\/f><v>40<\/v>/u);
  assert.ok(files["xl/drawings/notes1.vml"]);
  files["xl/comments1.xml"] = strToU8(strFromU8(files["xl/comments1.xml"]!).replace("confirm", "approve"));
  const imported = importXlsx(zipSync(files)); assert.equal(imported.source, "xlsx"); assert.equal(imported.workbook.sheets[0]!.cells.A1?.note, "Review <this> & approve");
});

test("draft recovery retains offline changes across sessions and clears only after acknowledgement", async () => {
  let stored: import("../src/session.js").WorkbookDraft | null = null;
  const drafts = { async read() { return structuredClone(stored); }, async write(_id: string, value: import("../src/session.js").WorkbookDraft) { stored = structuredClone(value); }, async clear() { stored = null; } };
  const repository = new RevisionWorkbookRepository(new InMemoryWorkbookStateRepository()); await repository.create(initial());
  const offline = new WorkbookSession(initial(), undefined, undefined, drafts); offline.edit(changed(initial(), "A1", 123)); await new Promise(resolve => setTimeout(resolve, 0));
  assert.ok(stored);
  const recovered = new WorkbookSession(initial(), { read: () => repository.get("book"), save: input => repository.save(input) }, () => "recover", drafts);
  await recovered.recover(); assert.equal(recovered.getSnapshot().workbook.sheets[0]!.cells.A1?.value, 123); assert.equal(recovered.getSnapshot().status, "dirty");
  await recovered.save(); await new Promise(resolve => setTimeout(resolve, 0)); assert.equal(stored, null); assert.equal((await repository.get("book"))!.sheets[0]!.cells.A1?.value, 123);
});

test("series fill and sparse viewport dimensions handle large row counts without allocating every row", () => {
  let book = initial(); book = changed(changed(book, "A1", 2), "A2", 4);
  book = applyWorkbookCommands(book, [{ kind: "fill", sheetId: book.activeSheetId, source: { start: "A1", end: "A2" }, target: { start: "A1", end: "A5" } }]);
  assert.equal(book.sheets[0]!.cells.A5?.value, 10);
  const layout = dimensionLayout(1_000_000, 32, [{ index: 2, size: 64 }, { index: 3, hidden: true }]);
  assert.equal(layout.offset(4), 96); assert.equal(layout.at(96), 4); assert.deepEqual(layout.window(2, 3), [2, 4, 5]); assert.equal(layout.total, 32_000_000);
});

test("history restore retries the identical command after an unknown commit result", async () => {
  const repository = new RevisionWorkbookRepository(new InMemoryWorkbookStateRepository()), service = new WorkbookService(repository, { async assert() {} }); await service.create("owner", initial());
  const current = (await service.read("owner", "book"))!; await service.save("owner", { workbook: changed(current, "A1", 42), expectedRevision: current.revision, idempotencyKey: "edit" });
  const latest = (await service.read("owner", "book"))!; let attempts = 0; const keys: string[] = [];
  const session = new WorkbookSession(latest, { read: () => service.read("owner", "book"), save: input => service.save("owner", input), async restore(input) { keys.push(input.idempotencyKey); const result = await service.restore("owner", "book", input.revision, input.expectedRevision, input.idempotencyKey); if (++attempts === 1) throw new Error("response-lost"); return result; } });
  await session.restore(1); assert.equal(session.getSnapshot().status, "error"); await session.save(); assert.equal(session.getSnapshot().status, "saved"); assert.equal(keys[0], keys[1]); assert.equal((await service.read("owner", "book"))!.revision, 3);
});

test("criteria conditional formatting survives native XLSX projection without an embedded snapshot", () => {
  const book = initial(); book.sheets[0]!.conditionalFormats = [{ range: { start: "A1", end: "A3" }, criterion: ">100", style: { bold: true, fillColor: "#FFAA33" } }];
  const files = unzipSync(exportXlsx(book).bytes); delete files["customXml/disnote-workbook.xml"];
  assert.match(strFromU8(files["xl/worksheets/sheet1.xml"]!), /COUNTIF\(A1,&quot;&gt;100&quot;\)&gt;0/u);
  assert.deepEqual(importXlsx(zipSync(files)).workbook.sheets[0]!.conditionalFormats, book.sheets[0]!.conditionalFormats);
});

test("sorting uses computed values and clearing contents preserves formatting", () => {
  let book = initial(); const sheetId = book.activeSheetId;
  book = applyWorkbookCommands(book, [pasteRange(sheetId, "A1", "=10+10\tFirst\n=2+3\tSecond")]);
  book = applyWorkbookCommands(book, [{ kind: "sort", sheetId, range: { start: "A1", end: "B2" }, column: 1, direction: "asc" }]);
  assert.equal(book.sheets[0]!.cells.B1?.value, "Second");
  book = setCell(book, sheetId, "C1", { value: 10, style: { bold: true }, note: "review" });
  book = applyWorkbookCommands(book, [{ kind: "clear", sheetId, range: { start: "C1", end: "C1" } }]);
  assert.deepEqual(book.sheets[0]!.cells.C1, { style: { bold: true }, note: "review" });
});

test("remote updates cannot replace a cell while it is being edited; competing edits become a conflict", async () => {
  const repository = new RevisionWorkbookRepository(new InMemoryWorkbookStateRepository()); const start = initial(); await repository.create(start);
  const session = new WorkbookSession(start, { read: () => repository.get("book"), save: input => repository.save(input) });
  session.setInteracting(true); await repository.save({ workbook: changed(start, "A1", 20), expectedRevision: 1, idempotencyKey: "remote" });
  await session.refresh(); assert.equal(session.getSnapshot().workbook.sheets[0]!.cells.A1, undefined);
  session.edit(changed(start, "A1", 30)); session.setInteracting(false); await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(session.getSnapshot().status, "conflict"); assert.equal(session.getSnapshot().workbook.sheets[0]!.cells.A1?.value, 30);
});
