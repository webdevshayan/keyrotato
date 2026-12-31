import { createHmac, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";

/**
 * Admin auth: a single ADMIN_PASSWORD gates every admin surface. The session
 * cookie holds an HMAC of a version label keyed by the password itself, so
 * rotating the password invalidates all sessions.
 *
 * No secrets in logs; the password is compared in constant time.
 */

export const ADMIN_COOKIE = "kr_admin";

export function adminSessionToken(password: string): string {
  return createHmac("sha256", password).update("keyrotato-admin-v1").digest("hex");
}

export function expectedPassword(): string | null {
  const p = process.env.ADMIN_PASSWORD;
  return p && p.length > 0 ? p : null;
}

export function constantTimeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) {
    // Compare anyway to keep timing flat, then fail.
    timingSafeEqual(ab, ab);
    return false;
  }
  return timingSafeEqual(ab, bb);
}

/** True when the request carries a valid admin session cookie. */
export function isAdminRequest(req: NextRequest): boolean {
  const password = expectedPassword();
  if (!password) return false; // fail closed when not configured
  const cookie = req.cookies.get(ADMIN_COOKIE)?.value;
  if (!cookie) return false;
  return constantTimeEqual(cookie, adminSessionToken(password));
}

/** Cookie flags: Secure only on https (so localhost http dev works). */
export function cookieSecure(req: NextRequest): boolean {
  const proto = req.headers.get("x-forwarded-proto");
  return proto === "https";
}

/**
 * In-memory sliding-window rate limiter for admin endpoints. Per-instance
 * (documented): the point is to blunt credential stuffing, not to be a
 * global quota — Turso-side accounting would add latency to every login.
 */
const buckets = new Map<string, number[]>();

export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const arr = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (arr.length >= limit) {
    buckets.set(key, arr);
    return false;
  }
  arr.push(now);
  buckets.set(key, arr);
  if (buckets.size > 10_000) buckets.clear(); // bound memory
  return true;
}

export function clientIp(req: NextRequest): string {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    req.headers.get("x-real-ip") ??
    "unknown"
  );
}
