import assert from 'node:assert/strict';
import test from 'node:test';
import { createDocument, createDefaultRegistry, paragraph, text } from '@disnote/core';
import { createWorkbook } from '@disnote/sheets';
import { createContentHost, CONTENT_HOST } from './create-content-host.js';

function collection() {
  const records = new Map<string, Record<string, unknown>>();
  return {
    async createIndex() {},
    async findOne(filter: Record<string, unknown>) { return structuredClone([...records.values()].find(record => Object.entries(filter).every(([key, value]) => record[key] === value)) ?? null); },
    async insertOne(record: Record<string, unknown>) { if (records.has(String(record.id))) throw Object.assign(new Error('duplicate'), { code: 11000 }); records.set(String(record.id), structuredClone(record)); },
    async updateOne(filter: Record<string, unknown>, update: Record<string, unknown>) { const found = await this.findOne(filter); if (!found) return { matchedCount: 0 }; records.set(String(found.id), structuredClone(update.$set as Record<string, unknown>)); return { matchedCount: 1 }; },
  };
}

test('combined content host reopens document and workbook state with mandatory host policies', async () => {
  const documents = collection(), workbooks = collection(); let subject: string | null = 'owner';
  const dependencies = { documents, workbooks, registry: createDefaultRegistry(), authenticate: async () => subject,
    documentPolicy: { async assert(actor: string) { if (actor !== 'owner') throw new Error('document-access-denied'); } },
    workbookPolicy: { async assert(actor: string) { if (actor !== 'owner') throw new Error('spreadsheet-access-denied'); } },
  };
  const first = await createContentHost(dependencies);
  const request = (path: string, body?: unknown) => new Request(`https://host.test${path}`, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const document = createDocument({ id: 'page', blocks: [paragraph([text('Document')])] });
  assert.equal((await first.handle(request(`${CONTENT_HOST.DOCUMENTS}page`, { document, title: 'Page', slug: 'page', locale: 'en', kind: 'ARTICLE', actor: 'forged' }))).status, 201);
  assert.equal((await first.handle(request(`${CONTENT_HOST.WORKBOOKS}book`, { workbook: createWorkbook({ id: 'book', title: 'Workbook' }) }))).status, 201);
  const reopened = await createContentHost(dependencies);
  assert.equal((await reopened.documents.read('owner', 'page'))?.stored.createdBy, 'owner');
  assert.equal((await reopened.workbooks.read('owner', 'book'))?.metadata.createdBy, 'owner');
  subject = 'other'; assert.equal((await reopened.handle(request(`${CONTENT_HOST.DOCUMENTS}page`))).status, 403); assert.equal((await reopened.handle(request(`${CONTENT_HOST.WORKBOOKS}book`))).status, 403);
  subject = null; assert.equal((await reopened.handle(request(`${CONTENT_HOST.DOCUMENTS}page`))).status, 401);
});
