import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorkbook, createWorksheet, mergeWorkbooks, setCell, WorkbookSession, type SpreadsheetWorkbook } from '../src/index.js';

const initial = () => createWorkbook({ id: 'book', title: 'Book', sheets: [createWorksheet({ id: 'a', name: 'A' }), createWorksheet({ id: 'b', name: 'B' }), createWorksheet({ id: 'c', name: 'C' })] });

test('workbook reconciliation preserves local sheet order, locale, tags and disjoint custom metadata', () => {
  const base = initial(), local = structuredClone(base), remote = setCell(base, 'a', 'A1', { value: 9 });
  local.sheets.reverse(); local.locale = 'vi'; local.metadata.tags = ['finance']; local.metadata.custom = { ownerView: 'budget' }; remote.metadata.custom = { source: 'server' };
  const result = mergeWorkbooks(base, local, remote);
  // Independent keys in a newly created metadata object are intentionally a conflict.
  assert.ok(result.conflicts.includes('metadata/custom'));
  remote.metadata.custom = undefined;
  const clean = mergeWorkbooks(base, local, remote); assert.deepEqual(clean.conflicts, []);
  assert.deepEqual(clean.workbook.sheets.map(sheet => sheet.id), ['c', 'b', 'a']); assert.equal(clean.workbook.locale, 'vi'); assert.deepEqual(clean.workbook.metadata.tags, ['finance']); assert.equal(clean.workbook.sheets[2]!.cells.A1?.value, 9);
  remote.sheets = [remote.sheets[1]!, remote.sheets[0]!, remote.sheets[2]!]; assert.ok(mergeWorkbooks(base, local, remote).conflicts.includes('sheetOrder'));
});

test('late refresh cannot regress acknowledged revisions or replace an active edit', async () => {
  const base = initial(), responses: ((value: SpreadsheetWorkbook) => void)[] = [];
  const session = new WorkbookSession(base, { read: () => new Promise(resolve => responses.push(resolve)), async save() { throw new Error(); } });
  const first = session.refresh(), second = session.refresh();
  responses[1]!({ ...base, revision: 3, title: 'Newest' }); await second;
  responses[0]!({ ...base, revision: 2, title: 'Old' }); await first; assert.equal(session.getSnapshot().workbook.title, 'Newest');
  const third = session.refresh(); session.setInteracting(true); responses[2]!({ ...base, revision: 4, title: 'Remote' }); await third;
  assert.equal(session.getSnapshot().workbook.title, 'Newest');
});

test('mismatched workbook responses preserve the local draft across save, discard and keep-draft', async () => {
  const base = initial(), other = { ...base, id: 'other' };
  const session = new WorkbookSession(base, { async read() { return other; }, async save() { return { ok: true, workbook: other, idempotent: false }; } });
  session.edit(setCell(base, 'a', 'A1', { value: 42 })); await session.save();
  assert.equal(session.getSnapshot().status, 'error'); await session.discard(); await session.keepDraft();
  assert.equal(session.getSnapshot().workbook.id, 'book'); assert.equal(session.getSnapshot().workbook.sheets[0]!.cells.A1?.value, 42);
});
