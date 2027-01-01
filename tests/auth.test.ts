import { afterEach, describe, expect, it } from "vitest";
import {
  bearerToken,
  gatewayKeyConfigured,
  isValidAdminSession,
  isValidGatewayKey,
  mintAdminSession,
  publicGatewayOptIn,
} from "@/lib/auth";

const PASSWORD = "correct-horse-battery-staple";

function withEnv(vars: Record<string, string | undefined>, fn: () => void): void {
  const saved = Object.entries(vars).map(([k]) => [k, process.env[k]]);
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    fn();
  } finally {
    for (const [k, v] of saved as [string, string | undefined][]) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

describe("admin session tokens", () => {
  it("mints a token that validates", () => {
    const tok = mintAdminSession(PASSWORD, 1_000_000);
    expect(tok.startsWith("v2:")).toBe(true);
    expect(isValidAdminSession(tok, PASSWORD, 1_000_000 + 1)).toBe(true);
    expect(isValidAdminSession(tok, PASSWORD, 1_000_000 + 12 * 60 * 60 * 1000 - 1)).toBe(true);
  });

  it("rejects expired, tampered, and wrong-password tokens", () => {
    const tok = mintAdminSession(PASSWORD, 0);
    expect(isValidAdminSession(tok, PASSWORD, 12 * 60 * 60 * 1000 + 1)).toBe(false); // expired
    const parts = tok.split(":");
    const tampered = `v2:${parts[1]}:${Number(parts[2]) + 60_000}:${parts[3]}`; // expiry shift
    expect(isValidAdminSession(tampered, PASSWORD, 1)).toBe(false);
    expect(isValidAdminSession(`v2:${parts[1]}:${parts[2]}:${"0".repeat(64)}`, PASSWORD, 1)).toBe(false);
    expect(isValidAdminSession(tok, "other-password", 1)).toBe(false);
    expect(isValidAdminSession(undefined, PASSWORD, 1)).toBe(false);
    expect(isValidAdminSession("garbage", PASSWORD, 1)).toBe(false);
  });

  it("mints a distinct token per login (no static cookie value)", () => {
    const a = mintAdminSession(PASSWORD, 1_000_000);
    const b = mintAdminSession(PASSWORD, 1_000_000);
    expect(a).not.toBe(b);
    // both validate independently
    expect(isValidAdminSession(a, PASSWORD, 1_000_001)).toBe(true);
    expect(isValidAdminSession(b, PASSWORD, 1_000_001)).toBe(true);
  });
});

describe("gateway key", () => {
  afterEach(() => {
    delete process.env.GATEWAY_API_KEY;
    delete process.env.PUBLIC_GATEWAY;
  });

  it("accepts only the exact configured key", () => {
    withEnv({ GATEWAY_API_KEY: "sk-gw-secret" }, () => {
      expect(gatewayKeyConfigured()).toBe(true);
      expect(isValidGatewayKey("sk-gw-secret")).toBe(true);
      expect(isValidGatewayKey("sk-gw-wrong")).toBe(false);
      expect(isValidGatewayKey("")).toBe(false);
      expect(isValidGatewayKey(null)).toBe(false);
    });
  });

  it("fails closed when unset and no public opt-in", () => {
    withEnv({ GATEWAY_API_KEY: undefined, PUBLIC_GATEWAY: undefined }, () => {
      expect(gatewayKeyConfigured()).toBe(false);
      expect(publicGatewayOptIn()).toBe(false);
      expect(isValidGatewayKey("anything")).toBe(false);
    });
  });

  it("recognizes the explicit public-mode opt-in", () => {
    withEnv({ GATEWAY_API_KEY: undefined, PUBLIC_GATEWAY: "1" }, () => {
      expect(gatewayKeyConfigured()).toBe(false);
      expect(publicGatewayOptIn()).toBe(true);
    });
    withEnv({ PUBLIC_GATEWAY: "0" }, () => {
      expect(publicGatewayOptIn()).toBe(false);
    });
  });

  it("extracts the bearer token from the Authorization header", () => {
    const req = new Request("https://x.test/", { headers: { authorization: "Bearer sk-gw" } }) as never;
    expect(bearerToken(req)).toBe("sk-gw");
    const none = new Request("https://x.test/") as never;
    expect(bearerToken(none)).toBe(null);
    const wrongScheme = new Request("https://x.test/", { headers: { authorization: "Basic abc" } }) as never;
    expect(bearerToken(wrongScheme)).toBe(null);
  });
});
