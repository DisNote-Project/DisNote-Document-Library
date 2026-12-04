import assert from "node:assert/strict";
import { test } from "node:test";
import { articleRegistry, createDocument, paragraph, text } from "../src/core/index.js";
import { createDocumentAIHttpHandler, DocumentAIService } from "../src/search-ai/index.js";

const document = () => createDocument({ id: "doc", metadata: { title: "AI HTTP" }, blocks: [paragraph([text("Before")], { id: "block" })] });

test("document AI HTTP boundary authenticates and keeps preview separate from confirmation", async () => {
  const current = document();
  const service = new DocumentAIService({ async generate() { return [{ kind: "update", blockId: "block", patch: { content: [text("After")] } }]; } }, { async assert() {} }, articleRegistry);
  const handler = createDocumentAIHttpHandler({ service, async authenticate(request) { return request.headers.get("authorization") === "Bearer session" ? "member" : null; } });
  const unauthorized = await handler(new Request("https://host.test/ai/documents/doc/preview", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ document: current, prompt: "Rewrite" }) }));
  assert.equal(unauthorized.status, 401);
  const previewResponse = await handler(new Request("https://host.test/ai/documents/doc/preview", { method: "POST", headers: { authorization: "Bearer session", "content-type": "application/json" }, body: JSON.stringify({ document: current, prompt: "Rewrite" }) }));
  assert.equal(previewResponse.status, 200);
  const preview = await previewResponse.json();
  assert.equal(preview.document.blocks[0].content[0].text, "After");
  const confirmResponse = await handler(new Request("https://host.test/ai/documents/doc/confirm", { method: "POST", headers: { authorization: "Bearer session", "content-type": "application/json" }, body: JSON.stringify({ current, preview }) }));
  assert.equal(confirmResponse.status, 200);
  assert.equal((await confirmResponse.json()).blocks[0].content[0].text, "After");
});

test("document AI HTTP boundary rejects stale and mismatched input", async () => {
  const service = new DocumentAIService({ async generate() { return [{ kind: "update", blockId: "block", patch: { content: [text("After")] } }]; } }, { async assert() {} }, articleRegistry);
  const handler = createDocumentAIHttpHandler({ service, async authenticate() { return "member"; } });
  const mismatch = await handler(new Request("https://host.test/ai/documents/other/preview", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ document: document(), prompt: "Rewrite" }) }));
  assert.equal(mismatch.status, 400);
  const preview = await (await handler(new Request("https://host.test/ai/documents/doc/preview", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ document: document(), prompt: "Rewrite" }) }))).json();
  const changed = document(); changed.metadata.title = "Changed concurrently";
  const stale = await handler(new Request("https://host.test/ai/documents/doc/confirm", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ current: changed, preview }) }));
  assert.equal(stale.status, 409);
});
