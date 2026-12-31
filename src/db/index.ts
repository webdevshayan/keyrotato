import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import * as schema from "./schema";

/**
 * Single libsql client for the Turso database. The URL embeds its auth token
 * (both live in server-side env only; nothing client-side touches this).
 */
function makeDb() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not configured");
  const client = createClient({ url });
  return drizzle(client, { schema });
}

type Db = ReturnType<typeof makeDb>;

let cached: Db | null = null;

export function getDb(): Db {
  cached ??= makeDb();
  return cached;
}

export type { Db };
export { schema };
