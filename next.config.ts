import type { NextConfig } from "next";

/**
 * Baseline security headers. The platform already serves HSTS on its
 * domains, so it is not duplicated here. CSP added by the security-headers
 * audit (2027-01): built from what the app actually loads — all scripts/CSS
 * are same-origin /_next chunks; the App Router streams RSC flight data
 * through INLINE <script> tags, so script-src needs 'unsafe-inline'
 * (upgrade path: per-request nonces via middleware, then drop it). The LLM
 * provider APIs are called server-side, so connect-src stays 'self'.
 */
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'; object-src 'none'" },
];

const nextConfig: NextConfig = {
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
};

export default nextConfig;
