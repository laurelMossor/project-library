/**
 * Local-database reset shared by Playwright and the database tests.
 * Refuses anything that isn't localhost. Never point this at production.
 */

import { config } from "dotenv";
import { existsSync } from "fs";
import { resolve } from "path";
import { Pool } from "pg";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

export function loadEnv() {
  const cwd = process.cwd();
  const files = [".env", ".env.development", ".env.local"];
  for (const file of files) {
    const p = resolve(cwd, file);
    if (existsSync(p)) config({ path: p, override: true });
  }
}

export function assertLocalDatabase(connectionString: string) {
  let host: string;
  try {
    host = new URL(connectionString).hostname;
  } catch {
    throw new Error("DATABASE_URL is not a valid URL.");
  }
  if (!LOCAL_HOSTS.has(host)) {
    throw new Error(
      `Refusing to strip a non-local database (host: ${host}). This reset only runs against localhost.`
    );
  }
}

/** Terminate other clients and empty every application table. Leaves `_prisma_migrations`. */
export async function resetDatabase(connectionString: string) {
  assertLocalDatabase(connectionString);
  const pool = new Pool({ connectionString, max: 1 });
  try {
    await pool.query(`
      SELECT pg_terminate_backend(pid)
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND pid <> pg_backend_pid()
        AND backend_type = 'client backend'
    `);
    await pool.query(`
      DO $$ DECLARE r RECORD;
      BEGIN
        FOR r IN (
          SELECT tablename
          FROM pg_tables
          WHERE schemaname = 'public'
            AND tablename <> '_prisma_migrations'
        ) LOOP
          EXECUTE 'TRUNCATE TABLE ' || quote_ident(r.tablename) || ' RESTART IDENTITY CASCADE';
        END LOOP;
      END $$;
    `);
  } finally {
    await pool.end();
  }
}
