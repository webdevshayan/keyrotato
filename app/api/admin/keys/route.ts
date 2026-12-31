import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { encryptSecret } from "@/lib/crypto";
import { isAdminRequest, rateLimit, clientIp } from "@/lib/auth";
import { isProvider, nextResetAt } from "@/lib/rotation";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** List keys — never includes key material, only metadata. */
export async function GET(req: NextRequest) {
  if (!isAdminRequest(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const keys = await getDb().select().from(schema.providerKeys);
  return NextResponse.json({
    keys: keys.map((k) => ({
      id: k.id,
      provider: k.provider,
      label: k.label,
      quotaPerDay: k.quotaPerDay,
      usedToday: k.usedToday,
      resetAt: k.resetAt,
      status: k.status,
      unhealthyUntil: k.unhealthyUntil,
      lastUsedAt: k.lastUsedAt,
      createdAt: k.createdAt,
    })),
  });
}

/** Add a key: {provider, label, key, quotaPerDay}. The plaintext is encrypted immediately. */
export async function POST(req: NextRequest) {
  if (!isAdminRequest(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!rateLimit(`keys-post:${clientIp(req)}`, 30, 60_000)) {
    return NextResponse.json({ error: "rate limited" }, { status: 429 });
  }

  let body: { provider?: string; label?: string; key?: string; quotaPerDay?: number };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  const provider = body.provider ?? "";
  if (!isProvider(provider)) {
    return NextResponse.json(
      { error: "provider must be one of: openai, openrouter, anthropic, gemini" },
      { status: 400 },
    );
  }
  const key = body.key ?? "";
  if (key.length < 8 || key.length > 400) {
    return NextResponse.json({ error: "key length invalid" }, { status: 400 });
  }
  const label = (body.label ?? `${provider}-${new Date().toISOString().slice(0, 10)}`).slice(0, 80);
  const quotaPerDay = Math.floor(body.quotaPerDay ?? 1000);
  if (quotaPerDay < 1 || quotaPerDay > 10_000_000) {
    return NextResponse.json({ error: "quotaPerDay out of range" }, { status: 400 });
  }

  const now = Date.now();
  const id = randomUUID();
  await getDb().insert(schema.providerKeys).values({
    id,
    provider,
    label,
    encryptedKey: encryptSecret(key),
    quotaPerDay,
    usedToday: 0,
    resetAt: nextResetAt(now),
    status: "active",
    unhealthyUntil: 0,
    lastUsedAt: null,
    createdAt: now,
  });
  return NextResponse.json({ ok: true, id }, { status: 201 });
}

/** Remove a key by id. */
export async function DELETE(req: NextRequest) {
  if (!isAdminRequest(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const id = req.nextUrl.searchParams.get("id") ?? "";
  if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });
  await getDb().delete(schema.providerKeys).where(eq(schema.providerKeys.id, id));
  return NextResponse.json({ ok: true });
}
