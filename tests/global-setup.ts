/**
 * Playwright global setup — runs once before all tests.
 *
 * Strips every application table, then reseeds from the packets. A previous
 * run can change alice or sam (password, handle, preferences); skipping the
 * seed when any user exists leaves login fixtures that no longer match.
 */

import { execSync } from "child_process";
import { assertInviteBackfill } from "./invite-backfill-check";
import { loadEnv, assertLocalDatabase, resetDatabase } from "./helpers/reset-db";
import { Pool } from "pg";

export default async function globalSetup() {
  loadEnv();

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      "DATABASE_URL not set. Make sure .env.development exists with DATABASE_URL set."
    );
  }
  assertLocalDatabase(connectionString);

  console.log("[setup] Stripping database...");
  await resetDatabase(connectionString);

  console.log("[setup] Checking invite backfill...");
  const pool = new Pool({ connectionString, max: 1 });
  try {
    await assertInviteBackfill(pool);
  } finally {
    await pool.end();
  }

  console.log("[setup] Reseeding...");
  execSync("npm run db:seed:dev", { stdio: "inherit" });
}
