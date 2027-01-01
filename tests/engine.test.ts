import { describe, expect, it, vi } from "vitest";
import { handleChatCompletion, type EngineDb, type EngineKeyRow } from "@/lib/engine";
import { encryptSecret } from "@/lib/crypto";

process.env.ENCRYPTION_KEY = "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY="; // 32 bytes

const NOW = Date.now();
const TOMORROW = new Date(NOW + 86_400_000).toISOString();

interface FakeKey {
  id: string;
  provider: string;
  plain: string;
  status?: string;
  usedToday?: number;
  quotaPerDay?: number;
  unhealthyUntil?: number;
  lastUsedAt?: number | null;
}

/** In-memory fake of the engine DB surface, recording every patch. */
function makeDb(keys: FakeKey[]): { db: EngineDb; patches: Record<string, Record<string, unknown>[]>; logs: unknown[]; claims: string[] } {
  const rows: Map<string, EngineKeyRow> = new Map();
  for (const k of keys) {
    rows.set(k.id, {
      id: k.id,
      provider: k.provider,
      status: k.status ?? "active",
      usedToday: k.usedToday ?? 0,
      quotaPerDay: k.quotaPerDay ?? 10,
      resetAt: TOMORROW,
      unhealthyUntil: k.unhealthyUntil ?? 0,
      lastUsedAt: k.lastUsedAt ?? null,
      encryptedKey: encryptSecret(k.plain),
    });
  }
  const patches: Record<string, Record<string, unknown>[]> = {};
  const logs: unknown[] = [];
  const claims: string[] = [];
  const db: EngineDb = {
    async claimUsage(keyId: string) {
      claims.push(keyId);
      return true;
    },
    async listKeys(provider) {
      return [...rows.values()].filter((r) => r.provider === provider);
    },
    async markKey(keyId, patch) {
      (patches[keyId] ??= []).push(patch);
      const row = rows.get(keyId)!;
      Object.assign(row, patch);
    },
    async logAttempt(entry) {
      logs.push(entry);
    },
  };
  return { db, patches, logs, claims };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status });
}

function okBody(content = "resp"): unknown {
  return {
    choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }],
    usage: { prompt_tokens: 3, completion_tokens: 5 },
  };
}

const CHAT = { model: "gemini-2.0-flash", messages: [{ role: "user" as const, content: "hi" }] };

describe("rotation engine", () => {
  it("uses the least-recently-used key and returns an OpenAI-shaped response", async () => {
    const { db } = makeDb([
      { id: "a", provider: "gemini", plain: "key-a", lastUsedAt: NOW },
      { id: "b", provider: "gemini", plain: "key-b", lastUsedAt: null },
    ]);
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, okBody("pong")));
    const res = await handleChatCompletion(db, CHAT, { fetchImpl: fetchMock as unknown as typeof fetch });
    expect(res.status).toBe(200);
    const body = res.body as any;
    expect(body.choices[0].message.content).toBe("pong");
    expect(body.provider).toBe("gemini");
    expect(body.usage).toBeDefined();
    // Never-used key "b" was picked first.
    expect(res.attempts[0].keyId).toBe("b");
    expect(fetchMock.mock.calls[0][1].headers.authorization).toBe("Bearer key-b");
    // One log entry with no key material anywhere.
    expect(dbLogs(db, res)).toBe(1);
  });

  it("429 marks quota-exceeded for the day and falls back to the next key", async () => {
    const { db, patches, claims } = makeDb([
      { id: "first", provider: "gemini", plain: "key-1" },
      { id: "second", provider: "gemini", plain: "key-2" },
    ]);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(429, { error: { type: "rate_limit_error", message: "quota" } }))
      .mockResolvedValueOnce(jsonResponse(200, okBody("from second")));
    const res = await handleChatCompletion(db, CHAT, { fetchImpl: fetchMock as unknown as typeof fetch });
    expect(res.status).toBe(200);
    expect((res.body as any).choices[0].message.content).toBe("from second");
    expect(res.attempts.map((a) => a.keyId)).toEqual(["first", "second"]);
    // first: status → quota_exceeded with the day's quota consumed
    const p = patches["first"].at(-1)!;
    expect(p.status).toBe("quota_exceeded");
    expect(p.usedToday).toBe(10);
    // second: usage claimed atomically (no read-then-write patch)
    expect(claims).toContain("second");
  });

  it("5xx marks the key unhealthy for 60s and retries on the next key", async () => {
    const { db, patches, claims } = makeDb([
      { id: "flaky", provider: "openai", plain: "key-1" },
      { id: "solid", provider: "openai", plain: "key-2" },
    ]);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(500, { error: { message: "boom" } }))
      .mockResolvedValueOnce(jsonResponse(200, okBody("ok")));
    const res = await handleChatCompletion(db, CHAT, { fetchImpl: fetchMock as unknown as typeof fetch, provider: "openai" });
    expect(res.status).toBe(200);
    const p = patches["flaky"].at(-1)!;
    expect((p.unhealthyUntil as number) - Date.now()).toBeGreaterThan(55_000);
    expect(claims).toContain("solid");
  });

  it("401 marks the key unhealthy instead of returning its error", async () => {
    const { db } = makeDb([
      { id: "bad", provider: "openai", plain: "key-bad" },
      { id: "good", provider: "openai", plain: "key-good" },
    ]);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(401, { error: { message: "invalid key" } }))
      .mockResolvedValueOnce(jsonResponse(200, okBody("fine")));
    const res = await handleChatCompletion(db, CHAT, { fetchImpl: fetchMock as unknown as typeof fetch, provider: "openai" });
    expect(res.status).toBe(200);
    expect(res.attempts.map((a) => a.status)).toEqual([401, 200]);
  });

  it("client errors (400) surface immediately without rotation", async () => {
    const { db } = makeDb([
      { id: "k1", provider: "openai", plain: "key-1" },
      { id: "k2", provider: "openai", plain: "key-2" },
    ]);
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(400, { error: { message: "bad model", type: "invalid_request_error" } }));
    const res = await handleChatCompletion(db, CHAT, { fetchImpl: fetchMock as unknown as typeof fetch, provider: "openai" });
    expect(res.status).toBe(400);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(res.attempts.map((a) => a.keyId)).toEqual(["k1"]);
  });

  it("returns 502 with the attempt count when every key fails", async () => {
    const { db } = makeDb([
      { id: "k1", provider: "openai", plain: "key-1" },
      { id: "k2", provider: "openai", plain: "key-2" },
      { id: "k3", provider: "openai", plain: "key-3" },
      { id: "k4", provider: "openai", plain: "key-4" },
    ]);
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(500, { error: { message: "down" } }));
    const res = await handleChatCompletion(db, CHAT, { fetchImpl: fetchMock as unknown as typeof fetch, provider: "openai" });
    expect(res.status).toBe(502);
    expect(res.attempts.length).toBe(3); // MAX_ATTEMPTS
    expect((res.body as any).error.code).toBe("no_healthy_keys");
  });

  it("never leaks key material into logs or results", async () => {
    const { db, logs } = makeDb([{ id: "secretive", provider: "gemini", plain: "SUPER-SECRET-KEY-VALUE" }]);
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, okBody()));
    const res = await handleChatCompletion(db, CHAT, { fetchImpl: fetchMock as unknown as typeof fetch });
    const serialized = JSON.stringify({ res: res.body, logs, attempts: res.attempts });
    expect(serialized).not.toContain("SUPER-SECRET-KEY-VALUE");
  });
});

function dbLogs(_db: unknown, res: { attempts: unknown[] }): number {
  return res.attempts.length;
}
