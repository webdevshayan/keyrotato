import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "turso",
  out: "./drizzle",
  dbCredentials: {
    url: process.env.TURSO_URL ?? process.env.DATABASE_URL ?? "",
    authToken: process.env.TURSO_AUTH_TOKEN ?? "",
  },
});
