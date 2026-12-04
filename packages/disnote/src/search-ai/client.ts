export const AI_CLIENT_ERRORS = {
  ABORTED: "ai-request-aborted",
  CONFIGURATION: "ai-provider-configuration-invalid",
  HTTP: "ai-provider-request-failed",
  RESPONSE: "ai-provider-response-invalid",
  LIMIT: "ai-provider-limit-exceeded",
} as const;

export const AI_CLIENT_LIMITS = {
  MAX_PROMPT_CHARACTERS: 250_000,
  MAX_IMAGES: 20,
  MAX_IMAGE_BYTES: 20 * 1024 * 1024,
  MAX_RESPONSE_CHARACTERS: 2_000_000,
} as const;

export type AIProviderProtocol = "openai-compatible" | "anthropic" | "gemini";

export interface AIImageInput {
  mimeType: "image/jpeg" | "image/png" | "image/webp" | "image/gif";
  bytes: Uint8Array;
}

export type AIMessageContent = string | readonly ({ type: "text"; text: string } | { type: "image"; image: AIImageInput })[];

export interface AICompletionMessage {
  role: "system" | "user" | "assistant";
  content: AIMessageContent;
}

export interface AICompletionRequest {
  messages: readonly AICompletionMessage[];
  temperature?: number;
  maxOutputTokens?: number;
  responseFormat?: "text" | "json";
  signal?: AbortSignal;
}

export interface AICompletionResult {
  text: string;
  provider: AIProviderProtocol;
  model: string;
  requestId?: string;
  usage?: { inputTokens?: number; outputTokens?: number };
}

export interface AICompletionClient {
  complete(request: AICompletionRequest): Promise<AICompletionResult>;
}

interface BaseProviderConfiguration {
  apiKey: string;
  model: string;
  endpoint?: string;
  headers?: Readonly<Record<string, string>>;
}

export type AIProviderConfiguration =
  | (BaseProviderConfiguration & { protocol: "openai-compatible" })
  | (BaseProviderConfiguration & { protocol: "anthropic"; version?: string })
  | (BaseProviderConfiguration & { protocol: "gemini" });

export type AIFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export function createAICompletionClient(configuration: AIProviderConfiguration, fetcher: AIFetch = fetch): AICompletionClient {
  const config = normalizeConfiguration(configuration);
  return {
    async complete(request) {
      assertRequest(request);
      const descriptor = buildRequest(config, request);
      let response: Response;
      try {
        response = await fetcher(descriptor.url, { method: "POST", headers: descriptor.headers, body: JSON.stringify(descriptor.body), ...(request.signal ? { signal: request.signal } : {}) });
      } catch (error) {
        const failure = new Error(request.signal?.aborted || (error instanceof DOMException && error.name === "AbortError") ? AI_CLIENT_ERRORS.ABORTED : AI_CLIENT_ERRORS.HTTP) as Error & { cause?: unknown };
        failure.cause = error;
        throw failure;
      }
      const text = await readBoundedResponse(response);
      if (!response.ok) throw new Error(`${AI_CLIENT_ERRORS.HTTP}:${response.status}`);
      const parsed = parseJson(text);
      const completion = extractCompletion(config.protocol, parsed);
      if (!completion.text.trim()) throw new Error(AI_CLIENT_ERRORS.RESPONSE);
      return { ...completion, provider: config.protocol, model: config.model, ...(response.headers.get("x-request-id") ? { requestId: response.headers.get("x-request-id")! } : {}) };
    },
  };
}

function normalizeConfiguration(configuration: AIProviderConfiguration): AIProviderConfiguration & { endpoint: string } {
  const apiKey = configuration.apiKey.trim(), model = configuration.model.trim();
  if (!apiKey || !model) throw new Error(AI_CLIENT_ERRORS.CONFIGURATION);
  const endpoint = configuration.endpoint?.trim() || defaultEndpoint(configuration.protocol, model);
  let parsed: URL;
  try { parsed = new URL(endpoint); } catch { throw new Error(AI_CLIENT_ERRORS.CONFIGURATION); }
  if (parsed.protocol !== "https:" && parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") throw new Error(AI_CLIENT_ERRORS.CONFIGURATION);
  return { ...configuration, apiKey, model, endpoint };
}

function defaultEndpoint(protocol: AIProviderProtocol, model: string): string {
  if (protocol === "openai-compatible") return "https://api.openai.com/v1/chat/completions";
  if (protocol === "anthropic") return "https://api.anthropic.com/v1/messages";
  return `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
}

function assertRequest(request: AICompletionRequest): void {
  let characters = 0, images = 0, imageBytes = 0;
  if (!request.messages.length) throw new Error(AI_CLIENT_ERRORS.CONFIGURATION);
  for (const message of request.messages) {
    if (typeof message.content === "string") characters += message.content.length;
    else for (const part of message.content) {
      if (part.type === "text") characters += part.text.length;
      else { images++; imageBytes += part.image.bytes.byteLength; }
    }
  }
  if (characters > AI_CLIENT_LIMITS.MAX_PROMPT_CHARACTERS || images > AI_CLIENT_LIMITS.MAX_IMAGES || imageBytes > AI_CLIENT_LIMITS.MAX_IMAGE_BYTES) throw new Error(AI_CLIENT_ERRORS.LIMIT);
  if (request.temperature !== undefined && (!Number.isFinite(request.temperature) || request.temperature < 0 || request.temperature > 2)) throw new Error(AI_CLIENT_ERRORS.CONFIGURATION);
  if (request.maxOutputTokens !== undefined && (!Number.isInteger(request.maxOutputTokens) || request.maxOutputTokens < 1 || request.maxOutputTokens > 100_000)) throw new Error(AI_CLIENT_ERRORS.CONFIGURATION);
}

function buildRequest(configuration: AIProviderConfiguration & { endpoint: string }, request: AICompletionRequest): { url: string; headers: Record<string, string>; body: unknown } {
  const commonHeaders = { "content-type": "application/json", ...configuration.headers };
  if (configuration.protocol === "openai-compatible") return {
    url: configuration.endpoint,
    headers: { ...commonHeaders, authorization: `Bearer ${configuration.apiKey}` },
    body: { model: configuration.model, messages: request.messages.map(message => ({ role: message.role, content: openAIContent(message.content) })), ...(request.temperature !== undefined ? { temperature: request.temperature } : {}), ...(request.maxOutputTokens ? { max_tokens: request.maxOutputTokens } : {}), ...(request.responseFormat === "json" ? { response_format: { type: "json_object" } } : {}) },
  };
  if (configuration.protocol === "anthropic") {
    const system = request.messages.filter(message => message.role === "system").map(message => contentText(message.content)).join("\n\n");
    return {
      url: configuration.endpoint,
      headers: { ...commonHeaders, "x-api-key": configuration.apiKey, "anthropic-version": configuration.version ?? "2023-06-01" },
      body: { model: configuration.model, max_tokens: request.maxOutputTokens ?? 4096, ...(system ? { system } : {}), messages: request.messages.filter(message => message.role !== "system").map(message => ({ role: message.role, content: anthropicContent(message.content) })), ...(request.temperature !== undefined ? { temperature: request.temperature } : {}) },
    };
  }
  const systemInstruction = request.messages.filter(message => message.role === "system").map(message => contentText(message.content)).join("\n\n");
  return {
    url: configuration.endpoint,
    headers: { ...commonHeaders, "x-goog-api-key": configuration.apiKey },
    body: { ...(systemInstruction ? { systemInstruction: { parts: [{ text: systemInstruction }] } } : {}), contents: request.messages.filter(message => message.role !== "system").map(message => ({ role: message.role === "assistant" ? "model" : "user", parts: geminiContent(message.content) })), generationConfig: { ...(request.temperature !== undefined ? { temperature: request.temperature } : {}), ...(request.maxOutputTokens ? { maxOutputTokens: request.maxOutputTokens } : {}), ...(request.responseFormat === "json" ? { responseMimeType: "application/json" } : {}) } },
  };
}

function openAIContent(content: AIMessageContent): string | unknown[] {
  if (typeof content === "string") return content;
  return content.map(part => part.type === "text" ? { type: "text", text: part.text } : { type: "image_url", image_url: { url: dataUrl(part.image) } });
}

function anthropicContent(content: AIMessageContent): unknown[] {
  if (typeof content === "string") return [{ type: "text", text: content }];
  return content.map(part => part.type === "text" ? { type: "text", text: part.text } : { type: "image", source: { type: "base64", media_type: part.image.mimeType, data: encodeBase64(part.image.bytes) } });
}

function geminiContent(content: AIMessageContent): unknown[] {
  if (typeof content === "string") return [{ text: content }];
  return content.map(part => part.type === "text" ? { text: part.text } : { inlineData: { mimeType: part.image.mimeType, data: encodeBase64(part.image.bytes) } });
}

function contentText(content: AIMessageContent): string {
  return typeof content === "string" ? content : content.filter(part => part.type === "text").map(part => part.type === "text" ? part.text : "").join("\n");
}

function dataUrl(image: AIImageInput): string { return `data:${image.mimeType};base64,${encodeBase64(image.bytes)}`; }

function encodeBase64(bytes: Uint8Array): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let output = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index]!, b = bytes[index + 1], c = bytes[index + 2];
    output += alphabet[a >> 2];
    output += alphabet[((a & 3) << 4) | ((b ?? 0) >> 4)];
    output += b === undefined ? "=" : alphabet[((b & 15) << 2) | ((c ?? 0) >> 6)];
    output += c === undefined ? "=" : alphabet[c & 63];
  }
  return output;
}

async function readBoundedResponse(response: Response): Promise<string> {
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > AI_CLIENT_LIMITS.MAX_RESPONSE_CHARACTERS * 4) throw new Error(AI_CLIENT_ERRORS.LIMIT);
  const text = await response.text();
  if (text.length > AI_CLIENT_LIMITS.MAX_RESPONSE_CHARACTERS) throw new Error(AI_CLIENT_ERRORS.LIMIT);
  return text;
}

function parseJson(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    return value as Record<string, unknown>;
  } catch { throw new Error(AI_CLIENT_ERRORS.RESPONSE); }
}

function extractCompletion(protocol: AIProviderProtocol, payload: Record<string, unknown>): Omit<AICompletionResult, "provider" | "model" | "requestId"> {
  if (protocol === "openai-compatible") {
    const choices = Array.isArray(payload["choices"]) ? payload["choices"] : [];
    const message = objectValue(objectValue(choices[0])["message"]);
    const usage = objectValue(payload["usage"]);
    return { text: stringValue(message["content"]), usage: { inputTokens: numberValue(usage["prompt_tokens"]), outputTokens: numberValue(usage["completion_tokens"]) } };
  }
  if (protocol === "anthropic") {
    const content = Array.isArray(payload["content"]) ? payload["content"] : [];
    const usage = objectValue(payload["usage"]);
    return { text: content.map(item => stringValue(objectValue(item)["text"])).filter(Boolean).join("\n"), usage: { inputTokens: numberValue(usage["input_tokens"]), outputTokens: numberValue(usage["output_tokens"]) } };
  }
  const candidates = Array.isArray(payload["candidates"]) ? payload["candidates"] : [];
  const parts = objectValue(objectValue(candidates[0])["content"])["parts"];
  const usage = objectValue(payload["usageMetadata"]);
  return { text: (Array.isArray(parts) ? parts : []).map(item => stringValue(objectValue(item)["text"])).filter(Boolean).join("\n"), usage: { inputTokens: numberValue(usage["promptTokenCount"]), outputTokens: numberValue(usage["candidatesTokenCount"]) } };
}

function objectValue(value: unknown): Record<string, unknown> { return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
function stringValue(value: unknown): string { return typeof value === "string" ? value : ""; }
function numberValue(value: unknown): number | undefined { return typeof value === "number" && Number.isFinite(value) ? value : undefined; }
