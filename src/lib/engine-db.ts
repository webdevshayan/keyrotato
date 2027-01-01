import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { providerKeys, requestLog } from "@/db/schema";
import type { EngineDb, EngineKeyRow } from "./engine";

/**
 * Drizzle/Turso-backed implementation of the engine's DB surface.
 * Keeps the engine itself storage-agnostic (and unit-testable).
 */
export function makeEngineDb(): EngineDb {
  const db = getDb();

  return {
    async claimUsage(keyId: string): Promise<boolean> {
      // Atomic conditional increment: 0 rows means used_today already equals
      // quota_per_day, i.e. another concurrent request exhausted the key.
      const res = await db.run(sql`
        UPDATE provider_keys
        SET used_today = used_today + 1, last_used_at = ${Date.now()}
        WHERE id = ${keyId} AND used_today < quota_per_day
      `);
      return (res.rowsAffected ?? 0) > 0;
    },

    async listKeys(provider: string): Promise<EngineKeyRow[]> {
      const rows = await db
        .select()
        .from(providerKeys)
        .where(and(eq(providerKeys.provider, provider), eq(providerKeys.status, "active")));
      // Only active rows are selected; disabled keys never reach the engine.
      return rows.map((k) => ({
        id: k.id,
        provider: k.provider,
        status: k.status,
        usedToday: k.usedToday,
        quotaPerDay: k.quotaPerDay,
        resetAt: k.resetAt,
        unhealthyUntil: k.unhealthyUntil,
        lastUsedAt: k.lastUsedAt,
        encryptedKey: k.encryptedKey,
      }));
    },

    async markKey(
      keyId: string,
      patch: {
        status?: string;
        usedToday?: number;
        resetAt?: string;
        unhealthyUntil?: number;
        lastUsedAt?: number;
      },
    ): Promise<void> {
      await db.update(providerKeys).set(patch).where(eq(providerKeys.id, keyId));
    },

    async logAttempt(entry: {
      requestId: string;
      provider: string;
      keyId: string;
      model?: string;
      latencyMs: number;
      status: number;
      errorCode?: string;
    }): Promise<void> {
      await db.insert(requestLog).values({
        id: crypto.randomUUID(),
        requestId: entry.requestId,
        provider: entry.provider,
        keyId: entry.keyId,
        model: entry.model ?? null,
        latencyMs: entry.latencyMs,
        status: entry.status,
        errorCode: entry.errorCode ?? null,
        createdAt: Date.now(),
      });
    },
  };
}
