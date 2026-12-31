import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * provider_keys — one row per upstream provider API key (encrypted at rest).
 * Extended beyond the spec's minimum with operational fields the rotation
 * engine needs: label, last_used_at (fair round-robin across serverless
 * instances), unhealthy_until (5xx backoff), and created_at.
 *
 * status: active | quota_exceeded | disabled
 *   - quota_exceeded flips back to active lazily when reset_at passes.
 *   - 5xx/401 upstream failures do NOT change status; they set
 *     unhealthy_until = now + 60_000 ms (health skip).
 */
export const providerKeys = sqliteTable("provider_keys", {
  id: text("id").primaryKey(),
  provider: text("provider").notNull(), // openai | openrouter | anthropic | gemini
  label: text("label").notNull(),
  encryptedKey: text("encrypted_key").notNull(),
  quotaPerDay: integer("quota_per_day").notNull(),
  usedToday: integer("used_today").notNull().default(0),
  resetAt: text("reset_at").notNull(), // ISO UTC of the next daily reset
  status: text("status").notNull().default("active"),
  unhealthyUntil: integer("unhealthy_until").notNull().default(0),
  lastUsedAt: integer("last_used_at"), // ms epoch, null = never used
  createdAt: integer("created_at").notNull(),
});

/**
 * request_log — one row per upstream attempt (spec shape + model + created).
 * Never contains key material.
 */
export const requestLog = sqliteTable("request_log", {
  id: text("id").primaryKey(),
  requestId: text("request_id").notNull(),
  provider: text("provider").notNull(),
  keyId: text("key_id").notNull(),
  model: text("model"),
  latencyMs: integer("latency_ms").notNull(),
  status: integer("status").notNull(),
  errorCode: text("error_code"),
  createdAt: integer("created_at").notNull(),
});
