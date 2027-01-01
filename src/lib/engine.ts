/**
 * The rotation engine: pick keys (round-robin, health-skip), call the
 * provider, apply the outcome (quota-exhaust / health-backoff / ok), fall
 * back up to MAX_ATTEMPTS times, and write one request_log row per attempt.
 *
 * DB access is injected so the whole engine is testable without Turso.
 * Key material is decrypted one key at a time and never logged.
 */

import { randomUUID } from "node:crypto";
import { callProvider, type ChatCompletionRequest } from "./adapters";
import {
  classifyUpstream,
  isExhausted,
  needsDailyReset,
  nextResetAt,
  pickOrder,
  type KeyCandidate,
} from "./rotation";
import { decryptSecret } from "./crypto";

export const MAX_ATTEMPTS = 3;

export interface EngineKeyRow extends KeyCandidate {
  encryptedKey: string;
}

export interface EngineDb {
  listKeys(provider: string): Promise<EngineKeyRow[]>;
  /** Persist an outcome for one key. */
  markKey(
    keyId: string,
    patch: {
      status?: string;
      usedToday?: number;
      resetAt?: string;
      unhealthyUntil?: number;
      lastUsedAt?: number;
    },
  ): Promise<void>;
  logAttempt(entry: {
    requestId: string;
    provider: string;
    keyId: string;
    model?: string;
    latencyMs: number;
    status: number;
    errorCode?: string;
  }): Promise<void>;
}

export interface EngineResult {
  status: number;
  body: unknown;
  /** Header metadata for observability. */
  attempts: { keyId: string; provider: string; status: number; errorCode?: string }[];
}

function nowMs(): number {
  return Date.now();
}

/** Lazily reset daily windows for keys whose resetAt has passed. */
async function applyDailyResets(db: EngineDb, provider: string, now: number): Promise<void> {
  const keys = await db.listKeys(provider);
  for (const k of keys) {
    if (needsDailyReset(k, now)) {
      await db.markKey(k.id, {
        status: "active",
        usedToday: 0,
        resetAt: nextResetAt(now),
      });
    }
  }
}

export async function handleChatCompletion(
  db: EngineDb,
  body: ChatCompletionRequest,
  opts: { fetchImpl?: typeof fetch; requestId?: string; provider?: string } = {},
): Promise<EngineResult> {
  const requestId = opts.requestId ?? randomUUID();
  const provider = opts.provider ?? inferProvider(body.model);
  const now = nowMs();
  await applyDailyResets(db, provider, now);

  const rows = await db.listKeys(provider);
  const ordered = pickOrder(rows, now);
  const attempts: EngineResult["attempts"] = [];

  for (const candidate of ordered.slice(0, MAX_ATTEMPTS)) {
    const startedAt = nowMs();
    let apiKey: string;
    try {
      apiKey = decryptSecret(candidate.encryptedKey);
    } catch (err) {
      // A key we cannot decrypt (wrong ENCRYPTION_KEY) is unusable: treat as
      // unhealthy and move on. The error is logged without any key material.
      console.error(
        JSON.stringify({
          level: "error",
          msg: "decrypt failed for key",
          keyId: candidate.id,
          error: String(err).slice(0, 120),
        }),
      );
      await db.markKey(candidate.id, { unhealthyUntil: nowMs() + 60_000 });
      attempts.push({ keyId: candidate.id, provider: candidate.provider, status: 0, errorCode: "decrypt_error" });
      continue;
    }

    const result = await callProvider(candidate.provider, apiKey, body, opts.fetchImpl);
    const latency = nowMs() - startedAt;
    const outcome = classifyUpstream(result.status, nowMs(), result.errorMessage);

    attempts.push({
      keyId: candidate.id,
      provider: candidate.provider,
      status: result.status,
      errorCode: result.errorCode,
    });

    // Request log: no key material, ever.
    await db.logAttempt({
      requestId,
      provider: candidate.provider,
      keyId: candidate.id,
      model: body.model,
      latencyMs: latency,
      status: result.status,
      errorCode: result.errorCode,
    });

    switch (outcome.kind) {
      case "ok": {
        // Claim the usage atomically: a plain read-then-write overshoots the
        // daily quota under concurrent requests. If we lose the race (another
        // request consumed the last slot), flip the key to exhausted.
        const claimed = await db.claimUsage(candidate.id);
        if (!claimed) {
          await db.markKey(candidate.id, {
            status: "quota_exceeded",
            resetAt: candidate.resetAt,
            lastUsedAt: nowMs(),
          });
        }
        return {
          status: 200,
          body: {
            id: result.upstreamRequestId ?? `kr-${requestId}`,
            object: "chat.completion",
            created: Math.floor(nowMs() / 1000),
            model: body.model,
            provider: candidate.provider,
            choices: [
              {
                index: 0,
                message: { role: "assistant", content: result.content },
                finish_reason: result.finishReason ?? "stop",
              },
            ],
            usage: result.usage
              ? {
                  prompt_tokens: result.usage.promptTokens,
                  completion_tokens: result.usage.completionTokens,
                  total_tokens: result.usage.promptTokens + result.usage.completionTokens,
                }
              : undefined,
          },
          attempts,
        };
      }
      case "quota_exceeded":
        // Mark the day's quota consumed; the next pickOrder skips it.
        await db.markKey(candidate.id, {
          status: "quota_exceeded",
          usedToday: candidate.quotaPerDay,
          resetAt: nextResetAt(nowMs()),
          lastUsedAt: nowMs(),
        });
        break;
      case "unhealthy":
        await db.markKey(candidate.id, {
          unhealthyUntil: outcome.until,
          lastUsedAt: nowMs(),
        });
        break;
      case "client_error":
        // Rotation cannot fix a bad request: surface it immediately.
        return {
          status: result.status >= 400 ? result.status : 400,
          body: {
            error: {
              message: result.errorMessage ?? "upstream rejected the request",
              type: "invalid_request_error",
              code: result.errorCode,
              request_id: requestId,
            },
          },
          attempts,
        };
    }
  }

  return {
    status: 502,
    body: {
      error: {
        message: `no usable ${provider} key available after ${attempts.length} attempt(s)`,
        type: "gateway_error",
        code: "no_healthy_keys",
        request_id: requestId,
        attempts: attempts.length,
      },
    },
    attempts,
  };
}

async function isExhaustedAfterUse(candidate: EngineKeyRow): Promise<boolean> {
  const now = nowMs();
  return isExhausted({ ...candidate, usedToday: candidate.usedToday + 1 }, now);
}

/**
 * Provider inference: the caller asks for a provider by model prefix
 * ("anthropic/claude-…" → anthropic) or explicitly via the x-kr-provider
 * header handled by the route. Keeps the unified endpoint OpenAI-compatible.
 */
export function inferProvider(model: string): string {
  if (model.startsWith("anthropic/") || model.startsWith("claude")) return "anthropic";
  if (model.startsWith("gemini") || model.startsWith("google/")) return "gemini";
  if (model.startsWith("openrouter")) return "openrouter";
  return "openai";
}
