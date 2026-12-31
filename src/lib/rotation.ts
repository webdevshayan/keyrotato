/**
 * Pure rotation + quota logic — no I/O, fully unit-testable.
 *
 * Selection is fair round-robin: usable keys ordered by `lastUsedAt` ascending
 * (never-used first). Because the order is derived from persisted state, it is
 * correct across serverless instances, unlike an in-memory cursor.
 *
 * Status model:
 *   active         — usable unless exhausted or unhealthy right now
 *   quota_exceeded — hit its daily cap (or upstream 429); revives at reset_at
 *   disabled       — administratively disabled, never picked
 * Health (5xx/401 backoff) lives in `unhealthyUntil` (ms epoch), not status,
 * so a transient upstream failure never flips a key administratively off.
 */

export type Provider = "openai" | "openrouter" | "anthropic" | "gemini";
export const PROVIDERS: readonly Provider[] = ["openai", "openrouter", "anthropic", "gemini"];

export function isProvider(p: string): p is Provider {
  return (PROVIDERS as readonly string[]).includes(p);
}

export interface KeyCandidate {
  id: string;
  provider: string;
  status: string;
  usedToday: number;
  quotaPerDay: number;
  resetAt: string; // ISO
  unhealthyUntil: number; // ms epoch
  lastUsedAt: number | null;
}

export function isExhausted(k: KeyCandidate, now: number): boolean {
  return k.usedToday >= k.quotaPerDay && k.resetAt > new Date(now).toISOString();
}

export function isUsable(k: KeyCandidate, now: number): boolean {
  return (
    k.status === "active" &&
    !isExhausted(k, now) &&
    k.unhealthyUntil <= now
  );
}

/**
 * Round-robin order: usable keys only, least-recently-used first
 * (never-used keys lead). Returns an empty array when nothing is usable.
 * Generic so richer row types (e.g. EngineKeyRow) flow through unchanged.
 */
export function pickOrder<T extends KeyCandidate>(keys: T[], now: number): T[] {
  return keys
    .filter((k) => k.status !== "disabled" && isUsable(k, now))
    .sort((a, b) => (a.lastUsedAt ?? -1) - (b.lastUsedAt ?? -1));
}

/** Keys whose daily window rolled over and must be reset before selection. */
export function needsDailyReset(k: KeyCandidate, now: number): boolean {
  return (
    (k.status === "quota_exceeded" || k.usedToday >= k.quotaPerDay) &&
    new Date(k.resetAt).getTime() <= now
  );
}

/** Next UTC-midnight ISO timestamp (the daily quota window). */
export function nextResetAt(now: number): string {
  const d = new Date(now);
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString();
}

/** Apply an upstream status to a candidate: what should change in the DB? */
export type UpstreamOutcome =
  | { kind: "ok" }
  | { kind: "quota_exceeded" }
  | { kind: "unhealthy"; until: number }
  | { kind: "client_error" }; // 4xx that rotation cannot fix (bad model, etc.)

const AUTH_ERROR_RE = /api[ _-]?key|unregistered|authentication|invalid[ _-]?key/i;

/**
 * @param errorMessage upstream error text — some providers signal a bad key
 *   with a 400 whose message names the API key (e.g. Google returns 400
 *   "Please pass a valid API key"), and those must rotate, not surface.
 */
export function classifyUpstream(
  status: number,
  now: number,
  errorMessage?: string,
): UpstreamOutcome {
  if (status >= 200 && status < 300) return { kind: "ok" };
  if (status === 429) return { kind: "quota_exceeded" };
  const authish400 = status === 400 && errorMessage !== undefined && AUTH_ERROR_RE.test(errorMessage);
  if (status === 401 || status === 403 || status >= 500 || authish400) {
    // Bad key or upstream trouble: same treatment, 60s health backoff.
    return { kind: "unhealthy", until: now + 60_000 };
  }
  return { kind: "client_error" };
}
