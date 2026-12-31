import { describe, expect, it } from "vitest";
import {
  classifyUpstream,
  isExhausted,
  needsDailyReset,
  nextResetAt,
  pickOrder,
  type KeyCandidate,
} from "@/lib/rotation";

const NOW = Date.parse("2026-12-31T12:00:00Z");
const TOMORROW = "2027-01-01T00:00:00.000Z";

function key(over: Partial<KeyCandidate>): KeyCandidate {
  return {
    id: over.id ?? "k",
    provider: "gemini",
    status: "active",
    usedToday: 0,
    quotaPerDay: 10,
    resetAt: TOMORROW,
    unhealthyUntil: 0,
    lastUsedAt: null,
    ...over,
  };
}

describe("rotation", () => {
  it("orders usable keys least-recently-used first, never-used leading", () => {
    const keys = [
      key({ id: "used-recent", lastUsedAt: NOW - 1000 }),
      key({ id: "never" }),
      key({ id: "used-older", lastUsedAt: NOW - 60_000 }),
    ];
    expect(pickOrder(keys, NOW).map((k) => k.id)).toEqual(["never", "used-older", "used-recent"]);
  });

  it("skips exhausted, unhealthy and disabled keys", () => {
    const keys = [
      key({ id: "exhausted", usedToday: 10 }),
      key({ id: "unhealthy", unhealthyUntil: NOW + 30_000 }),
      key({ id: "disabled", status: "disabled" }),
      key({ id: "exhausted-stale-reset", usedToday: 10, resetAt: "2020-01-01T00:00:00Z" }),
      key({ id: "usable" }),
    ];
    expect(pickOrder(keys, NOW).map((k) => k.id)).toEqual(["exhausted-stale-reset", "usable"]);
  });

  it("treats a key as exhausted only within its current window", () => {
    expect(isExhausted(key({ usedToday: 10, quotaPerDay: 10 }), NOW)).toBe(true);
    expect(isExhausted(key({ usedToday: 9, quotaPerDay: 10 }), NOW)).toBe(false);
  });

  it("flags daily resets that are due", () => {
    expect(needsDailyReset(key({ status: "quota_exceeded", resetAt: "2026-12-31T00:00:00Z" }), NOW)).toBe(true);
    expect(needsDailyReset(key({ status: "quota_exceeded", resetAt: TOMORROW }), NOW)).toBe(false);
    expect(needsDailyReset(key({ status: "active", usedToday: 3 }), NOW)).toBe(false);
  });

  it("nextResetAt is UTC midnight of the next day", () => {
    expect(nextResetAt(NOW)).toBe(TOMORROW);
    expect(nextResetAt(Date.parse("2026-12-31T23:59:59Z"))).toBe("2027-01-01T00:00:00.000Z");
  });

  it("classifies upstream statuses into outcomes", () => {
    expect(classifyUpstream(200, NOW)).toEqual({ kind: "ok" });
    expect(classifyUpstream(429, NOW)).toEqual({ kind: "quota_exceeded" });
    expect(classifyUpstream(500, NOW)).toEqual({ kind: "unhealthy", until: NOW + 60_000 });
    expect(classifyUpstream(403, NOW)).toEqual({ kind: "unhealthy", until: NOW + 60_000 });
    expect(classifyUpstream(400, NOW)).toEqual({ kind: "client_error" });
    expect(classifyUpstream(404, NOW)).toEqual({ kind: "client_error" });
    // Providers that signal a bad key with a 400 message must rotate:
    expect(
      classifyUpstream(400, NOW, "Please pass a valid API key"),
    ).toEqual({ kind: "unhealthy", until: NOW + 60_000 });
    expect(classifyUpstream(400, NOW, "malformed messages payload")).toEqual({
      kind: "client_error",
    });
  });
});
