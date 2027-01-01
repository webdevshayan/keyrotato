import { createHmac, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";

/**
 * Admin auth: a single ADMIN_PASSWORD gates every admin surface. Sessions are
 * stateless signed tokens (see mintAdminSession) so each login mints a fresh
 * cookie value; rotating the password invalidates all sessions.
 *
 * Gateway auth: POST /v1/chat/completions requires a GATEWAY_API_KEY bearer
 * token unless PUBLIC_GATEWAY=1 opts the deployment into the unauthenticated
 * mode explicitly. No secrets in logs; every secret comparison is constant time.
 */

export const ADMIN_COOKIE = "kr_admin";

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12h, mirrors the cookie maxAge
const SESSION_LABEL = "keyrotato-admin-v2";

function sessionMac(password: string, nonce: string, expires: string): string {
  return createHmac("sha256", password)
    .update(`${SESSION_LABEL}:${nonce}:${expires}`)
    .digest("hex");
}

/**
 * Mint a per-login session token: v2:<nonce-hex>:<expires-ms>:<hmac>.
 * The random nonce makes every login unique (no static, never-rotating
 * cookie value), the expiry bounds a stolen token's lifetime, and the
 * password is the signing key so rotating it revokes every live session.
 */
export function mintAdminSession(password: string, now: number = Date.now()): string {
  const nonce = randomBytes(16).toString("hex");
  const expires = String(now + SESSION_TTL_MS);
  return `v2:${nonce}:${expires}:${sessionMac(password, nonce, expires)}`;
}

/** Validate a minted session token (constant-time MAC compare, expiry enforced). */
export function isValidAdminSession(
  cookie: string | undefined,
  password: string,
  now: number = Date.now(),
): boolean {
  if (!cookie) return false;
  const parts = cookie.split(":");
  if (parts.length !== 4 || parts[0] !== "v2") return false;
  const [, nonce, expires, mac] = parts;
  if (!nonce || !expires || !mac) return false;
  const expiresMs = Number(expires);
  if (!Number.isFinite(expiresMs) || expiresMs <= now) return false;
  return constantTimeEqual(mac, sessionMac(password, nonce, expires));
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
  return isValidAdminSession(req.cookies.get(ADMIN_COOKIE)?.value, password);
}

/**
 * Gateway auth for POST /v1/chat/completions. Default: fail closed (503) when
 * GATEWAY_API_KEY is unset and PUBLIC_GATEWAY=1 has not opted this deployment
 * into the documented public mode. When a key is configured, callers must send
 * `Authorization: Bearer <GATEWAY_API_KEY>`. The SHA-256 digests of both sides
 * are compared, so neither key length nor prefix timing leaks.
 */
function sha256Hex(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

export function gatewayKeyConfigured(): boolean {
  const k = process.env.GATEWAY_API_KEY;
  return typeof k === "string" && k.length > 0;
}

export function publicGatewayOptIn(): boolean {
  return process.env.PUBLIC_GATEWAY === "1";
}

export function isValidGatewayKey(given: string | null): boolean {
  const expected = process.env.GATEWAY_API_KEY;
  if (!expected || !given) return false;
  return constantTimeEqual(sha256Hex(given), sha256Hex(expected));
}

export function bearerToken(req: NextRequest): string | null {
  const auth = req.headers.get("authorization") ?? "";
  return auth.startsWith("Bearer ") ? auth.slice(7).trim() || null : null;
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
