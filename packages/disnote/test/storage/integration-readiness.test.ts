import assert from 'node:assert/strict';
import test from 'node:test';
import { createDocument, createDefaultRegistry, paragraph, text } from '../../src/core/index.js';
import { DocumentService, createDocumentHttpHandler, InMemoryDocumentRepository, RevisionDocumentRepository, type DocumentStoreState, type DocumentStateRepository } from '../../src/storage/index.js';

const registry = createDefaultRegistry();
const document = (body = 'Draft') => createDocument({ id: 'page', now: '2026-12-03T00:00:00Z', blocks: [paragraph([text(body)], { id: 'p' })] });
function persistent(retention = {}) {
  const values = new Map<string, DocumentStoreState>();
  const store: DocumentStateRepository = {
    async read(id) { return structuredClone(values.get(id) ?? null); },
    async findBySlug(query) { return structuredClone([...values.values()].find(value => value.stored.slug === query.slug && value.stored.locale === query.locale) ?? null); },
    async write(state, expected) { const current = values.get(state.id); if (expected === null ? current : current?.revision !== expected) return false; values.set(state.id, structuredClone(state)); return true; },
  };
  return { values, repository: new RevisionDocumentRepository(store, registry, undefined, retention) };
}
const seed = { document: document(), slug: 'page', locale: 'en', kind: 'ARTICLE' as const, title: 'Page', actor: 'owner' };

test('document adapters reject reused retry keys with different content, actor or base revision', async () => {
  for (const repo of [persistent().repository, new InMemoryDocumentRepository({ registry })]) {
    await repo.create(seed);
    const request = { documentId: 'page', document: document('Saved'), expectedRevision: 1, idempotencyKey: '__proto__', actor: 'owner' };
    assert.deepEqual(await repo.saveDraft(request), { ok: true, revision: 2 });
    assert.deepEqual(await repo.saveDraft(structuredClone(request)), { ok: true, revision: 2 });
    for (const changed of [{ document: document('Changed') }, { actor: 'other' }, { expectedRevision: 2 }]) await assert.rejects(repo.saveDraft({ ...request, ...changed }), /idempotency-conflict/u);
    assert.equal((await repo.listRevisions('page')).length, 2);
  }
});

test('document legacy receipts are verified from immutable history before acknowledging retries', async () => {
  const { values, repository } = persistent(); await repository.create(seed);
  const request = { documentId: 'page', document: document('Saved'), expectedRevision: 1, idempotencyKey: 'legacy', actor: 'owner' };
  await repository.saveDraft(request); delete values.get('page')!.fingerprints;
  assert.deepEqual(await repository.saveDraft(request), { ok: true, revision: 2 });
  await assert.rejects(repository.saveDraft({ ...request, document: document('Changed') }), /idempotency-conflict/u);
});

test('document history and receipts are bounded while published/current revisions remain available', async () => {
  const { values, repository } = persistent({ historyLimit: 3, receiptLimit: 2, maxStateBytes: 12000 });
  await repository.create(seed); await repository.publish({ documentId: 'page', revision: 1, actor: 'owner' });
  for (let revision = 1; revision <= 7; revision++) await repository.saveDraft({ documentId: 'page', document: document(`Draft ${revision}`), expectedRevision: revision, idempotencyKey: `key-${revision}`, actor: 'owner' });
  assert.deepEqual((await repository.listRevisions('page')).map(item => item.revision), [1, 7, 8]);
  assert.equal(Object.keys(values.get('page')!.idempotency).length, 2);
  assert.equal((await repository.getPublishedBySlug({ slug: 'page', locale: 'en' }))?.revision.plainText, 'Draft');
  const before = structuredClone(values.get('page'));
  await assert.rejects(repository.saveDraft({ documentId: 'page', document: document('X'.repeat(15000)), expectedRevision: 8, idempotencyKey: 'too-large', actor: 'owner' }), /limit-exceeded/u);
  assert.deepEqual(values.get('page'), before);
});

test('default document retention never silently deletes historical revisions', async () => {
  const { values, repository } = persistent(); await repository.create(seed);
  for (let revision = 1; revision <= 52; revision++) await repository.saveDraft({ documentId: 'page', document: document(`Revision ${revision}`), expectedRevision: revision, idempotencyKey: `request-${revision}`, actor: 'owner' });
  assert.equal(values.get('page')!.revisions.length, 53);
  const bounded = persistent({ maxStateBytes: 1200 }); await bounded.repository.create(seed); const before = structuredClone(bounded.values.get('page'));
  await assert.rejects(bounded.repository.saveDraft({ documentId: 'page', document: document('X'.repeat(2000)), expectedRevision: 1, idempotencyKey: 'large', actor: 'owner' }), /limit-exceeded/u);
  assert.deepEqual(bounded.values.get('page'), before);
});

test('document HTTP/service lifecycle enforces trusted identity, policy, CAS, restore and publication', async () => {
  const repo = persistent().repository; let permitted = true;
  const service = new DocumentService(repo, { async assert(actor) { if (!permitted || actor !== 'owner') throw new Error('document-access-denied'); } }, { async publish() { throw new Error('event-outage'); } });
  const handler = createDocumentHttpHandler({ service, async authenticate(request) { return request.headers.get('test-session'); } });
  const request = (method: string, path = '', body?: unknown, actor = 'owner') => new Request(`https://test.local/documents/page${path}`, { method, headers: { 'test-session': actor, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  assert.equal((await handler(request('POST', '', { ...seed, actor: 'attacker' }))).status, 201);
  assert.equal((await service.read('owner', 'page'))?.stored.createdBy, 'owner');
  const draft = { document: document('Edited'), expectedRevision: 1, idempotencyKey: 'write', actor: 'attacker' };
  assert.equal((await handler(request('PUT', '', draft))).status, 200);
  assert.equal((await handler(request('PUT', '', { ...draft, document: document('Changed') }))).status, 409);
  assert.equal((await handler(request('POST', '/publish', { revision: 2 }))).status, 200);
  assert.equal((await handler(request('POST', '/restore', { revision: 1, expectedRevision: 2, idempotencyKey: 'restore' }))).status, 200);
  assert.equal((await service.read('owner', 'page'))?.revision.plainText, 'Draft');
  assert.equal((await repo.getPublishedBySlug({ slug: 'page', locale: 'en' }))?.revision.plainText, 'Edited');
  assert.equal((await handler(request('GET', '/history'))).status, 200);
  assert.equal((await handler(request('GET', '/revisions/0'))).status, 400);
  assert.equal((await handler(request('GET', '', undefined, ''))).status, 401);
  assert.equal((await handler(request('GET', '', undefined, 'other'))).status, 403);
  permitted = false; assert.equal((await handler(request('PUT', '', draft))).status, 403);
});

test('document HTTP rejects malformed bodies and hides infrastructure error details', async () => {
  const service = new DocumentService(persistent().repository, { async assert() { throw new Error('private-db-credentials'); } });
  const handler = createDocumentHttpHandler({ service, async authenticate() { return 'owner'; } });
  const failed = await handler(new Request('https://local.test/documents/page'));
  assert.equal(failed.status, 500); assert.ok(!(await failed.text()).includes('private-db'));
  assert.equal((await handler(new Request('https://local.test/documents/%ZZ'))).status, 400);
  assert.equal((await handler(new Request('https://local.test/documents/page', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '[' }))).status, 400);
  assert.equal((await handler(new Request('https://local.test/documents/page', { method: 'DELETE' }))).status, 405);
});
