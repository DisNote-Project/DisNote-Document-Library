import { test } from "node:test";
import assert from "node:assert/strict";
import { createAICompletionClient, createOperationDocumentAIProvider, type AIFetch, type AIProviderConfiguration } from "../src/search-ai/index.js";
import { createDocument, paragraph, text } from "../src/core/index.js";

test("OpenAI-compatible client supports 9Router-style endpoints without exposing credentials in payload", async () => {
  let request: { input?: string | URL | Request; init?: RequestInit } = {};
  const fetcher: AIFetch = async (input, init) => {
    request = { input, init };
    return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 4, completion_tokens: 1 } }), { status: 200, headers: { "content-type": "application/json", "x-request-id": "request-1" } });
  };
  const client = createAICompletionClient({ protocol: "openai-compatible", apiKey: "server-secret", model: "provider/model", endpoint: "https://api.9router.example/v1/chat/completions" }, fetcher);
  const result = await client.complete({ messages: [{ role: "user", content: "hello" }], responseFormat: "json" });
  assert.equal(result.text, "ok");
  assert.equal(result.requestId, "request-1");
  assert.equal(new Headers(request.init?.headers).get("authorization"), "Bearer server-secret");
  const body = JSON.parse(String(request.init?.body));
  assert.equal(body.model, "provider/model");
  assert.equal(JSON.stringify(body).includes("server-secret"), false);
});

test("Anthropic and Gemini strategies normalize provider-specific responses", async (context) => {
  const cases: { configuration: AIProviderConfiguration; response: unknown; expectedHeader: string; expectedText: string }[] = [
    { configuration: { protocol: "anthropic", apiKey: "secret-a", model: "claude-test" }, response: { content: [{ type: "text", text: "anthropic" }], usage: { input_tokens: 2, output_tokens: 3 } }, expectedHeader: "x-api-key", expectedText: "anthropic" },
    { configuration: { protocol: "gemini", apiKey: "secret-g", model: "gemini-test" }, response: { candidates: [{ content: { parts: [{ text: "gemini" }] } }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 6 } }, expectedHeader: "x-goog-api-key", expectedText: "gemini" },
  ];
  for (const item of cases) await context.test(item.configuration.protocol, async () => {
    let headers = new Headers();
    const client = createAICompletionClient(item.configuration, async (_input, init) => { headers = new Headers(init?.headers); return new Response(JSON.stringify(item.response), { status: 200 }); });
    const result = await client.complete({ messages: [{ role: "system", content: "rules" }, { role: "user", content: "request" }] });
    assert.equal(result.text, item.expectedText);
    assert.equal(headers.has(item.expectedHeader), true);
  });
});

test("document operation provider returns typed operations and rejects non-JSON output", async () => {
  const document = createDocument({ id: "doc", blocks: [paragraph([text("Before")], { id: "block" })] });
  const valid = createOperationDocumentAIProvider({ async complete() { return { text: '{"operations":[{"kind":"update","blockId":"block","patch":{"content":[{"type":"text","text":"After","marks":[]}]}}]}', provider: "openai-compatible", model: "test" }; } });
  const operations = await valid.generate({ prompt: "rewrite", document, context: [] });
  assert.equal(operations[0]?.kind, "update");
  const invalid = createOperationDocumentAIProvider({ async complete() { return { text: "not-json", provider: "gemini", model: "test" }; } });
  await assert.rejects(invalid.generate({ prompt: "rewrite", document, context: [] }), /ai-provider-response-invalid/);
});

test("provider client fails closed for unsafe endpoints, invalid responses and size limits", async () => {
  assert.throws(() => createAICompletionClient({ protocol: "openai-compatible", apiKey: "x", model: "m", endpoint: "http://remote.example/v1" }), /configuration-invalid/);
  const invalid = createAICompletionClient({ protocol: "openai-compatible", apiKey: "x", model: "m" }, async () => new Response("not-json", { status: 200 }));
  await assert.rejects(invalid.complete({ messages: [{ role: "user", content: "hello" }] }), /response-invalid/);
  const bounded = createAICompletionClient({ protocol: "openai-compatible", apiKey: "x", model: "m" }, async () => new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), { status: 200 }));
  await assert.rejects(bounded.complete({ messages: [{ role: "user", content: "x".repeat(250_001) }] }), /limit-exceeded/);
});
