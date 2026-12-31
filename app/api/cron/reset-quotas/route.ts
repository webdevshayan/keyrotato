import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { nextResetAt } from "@/lib/rotation";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Daily quota reset — belt-and-braces alongside the lazy reset in the
 * rotation engine. Guarded by CRON_SECRET (Authorization: Bearer <secret>).
 */
export async function POST(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "CRON_SECRET not configured" }, { status: 503 });
  }
  const given = req.headers.get("authorization") ?? "";
  if (given !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const now = Date.now();
  const db = getDb();
  const keys = await db.select().from(schema.providerKeys);
  let reset = 0;
  for (const k of keys) {
    const due =
      (k.status === "quota_exceeded" || k.usedToday >= k.quotaPerDay) &&
      new Date(k.resetAt).getTime() <= now;
    if (due) {
      await db
        .update(schema.providerKeys)
        .set({ status: "active", usedToday: 0, resetAt: nextResetAt(now) })
        .where(eq(schema.providerKeys.id, k.id));
      reset += 1;
    }
  }
  return NextResponse.json({ ok: true, reset });
}
