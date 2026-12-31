import { describe, expect, it, vi } from "vitest";
import { callProvider } from "@/lib/adapters";
import { decryptSecret, encryptSecret } from "@/lib/crypto";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status });
}

describe("provider adapters", () => {
  it("parses OpenAI-compatible success", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(200, {
        id: "chatcmpl-1",
        choices: [{ index: 0, message: { role: "assistant", content: "hi there" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 5, completion_tokens: 7 },
      }),
    );
    const res = await callProvider("openai", "k-test", { model: "gpt-4o-mini", messages: [{ role: "user", content: "hi" }] }, fetchMock as unknown as typeof fetch);
    expect(res.ok).toBe(true);
    expect(res.content).toBe("hi there");
    expect(res.usage).toEqual({ promptTokens: 5, completionTokens: 7 });
    // Wire shape: Bearer auth, OpenAI endpoint, model + messages passed through.
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.openai.com/v1/chat/completions");
    expect(init.headers.authorization).toBe("Bearer k-test");
    expect(JSON.parse(init.body)).toMatchObject({ model: "gpt-4o-mini" });
  });

  it("targets OpenRouter and Gemini OpenAI-compatible endpoints", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { choices: [{ message: { content: "x" } }] }));
    await callProvider("openrouter", "k", { model: "m", messages: [{ role: "user", content: "u" }] }, fetchMock as unknown as typeof fetch);
    expect(fetchMock.mock.calls[0][0]).toBe("https://openrouter.ai/api/v1/chat/completions");
    await callProvider("gemini", "k", { model: "m", messages: [{ role: "user", content: "u" }] }, fetchMock as unknown as typeof fetch);
    expect(fetchMock.mock.calls[1][0]).toBe("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
  });

  it("maps an Anthropic messages response to unified shape", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(200, {
        id: "msg_1",
        content: [{ type: "text", text: "hello from claude" }],
        stop_reason: "end_turn",
        usage: { input_tokens: 3, output_tokens: 4 },
      }),
    );
    const res = await callProvider("anthropic", "k", { model: "claude-3-5-haiku", messages: [{ role: "user", content: "u" }] }, fetchMock as unknown as typeof fetch);
    expect(res.ok).toBe(true);
    expect(res.content).toBe("hello from claude");
    expect(res.usage).toEqual({ promptTokens: 3, completionTokens: 4 });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect(init.headers["x-api-key"]).toBe("k");
    expect(init.headers["anthropic-version"]).toBe("2023-06-01");
    const body = JSON.parse(init.body);
    expect(body.max_tokens).toBe(1024); // anthropic requires max_tokens
    expect(body.messages).toEqual([{ role: "user", content: "u" }]);
  });

  it("lifts system prompts out of Anthropic messages", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { content: [{ type: "text", text: "ok" }] }));
    await callProvider(
      "anthropic",
      "k",
      { model: "claude-3-5-haiku", messages: [{ role: "system", content: "be terse" }, { role: "user", content: "u" }] },
      fetchMock as unknown as typeof fetch,
    );
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.system).toBe("be terse");
    expect(body.messages).toEqual([{ role: "user", content: "u" }]);
  });

  it("surfaces 429 with provider error details", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(429, { error: { type: "rate_limit_error", message: "quota reached" } }),
    );
    const res = await callProvider("openai", "k", { model: "m", messages: [{ role: "user", content: "u" }] }, fetchMock as unknown as typeof fetch);
    expect(res.ok).toBe(false);
    expect(res.status).toBe(429);
    expect(res.errorCode).toBe("rate_limit_error");
    expect(res.errorMessage).toBe("quota reached");
  });

  it("reports network failures without throwing", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("socket down"));
    const res = await callProvider("openai", "k", { model: "m", messages: [{ role: "user", content: "u" }] }, fetchMock as unknown as typeof fetch);
    expect(res.ok).toBe(false);
    expect(res.status).toBe(504);
    expect(res.errorCode).toBe("network_error");
  });
});

describe("secret encryption", () => {
  it("round-trips a provider key (AES-256-GCM)", () => {
    process.env.ENCRYPTION_KEY = "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY="; // 32 bytes
    const blob = encryptSecret("sk-or-v1-abc123");
    expect(blob.startsWith("v1:")).toBe(true);
    expect(blob).not.toContain("sk-or-v1-abc123");
    expect(decryptSecret(blob)).toBe("sk-or-v1-abc123");
    // A second encryption differs (random IV).
    expect(encryptSecret("sk-or-v1-abc123")).not.toBe(blob);
  });
});
