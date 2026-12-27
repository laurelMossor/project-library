/**
 * Playwright global teardown — runs once after all tests complete.
 *
 * Cleans up test artifacts that have no delete UI:
 *   - Pages with handle matching "playwright-test-*"
 *   - Messages sent by automated tests ("Hello from Playwright…")
 *   - Users created by the signup test (handle matching "tst*")
 *   - Email notification preferences left by the settings spec for the seed actors
 *     (rows are sparse — a stray toggle would shift the code defaults on the next run)
 *
 * Events, posts, and follows are cleaned up by their own tests and do not
 * need handling here.
 */

import { config } from "dotenv";
import { existsSync } from "fs";
import { resolve } from "path";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";

// Load env files in the same order as prisma/seed.ts
function loadEnv() {
  const cwd = process.cwd();
  const files = [".env", ".env.development", ".env.local"];
  for (const file of files) {
    const p = resolve(cwd, file);
    if (existsSync(p)) config({ path: p, override: true });
  }
}

export default async function globalTeardown() {
  loadEnv();

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.warn("[teardown] DATABASE_URL not set — skipping cleanup");
    return;
  }

  const pool = new Pool({ connectionString, max: 2 });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

  try {
    // Posts no longer cascade with their author, so clear test users' posts before deleting the users.
    await prisma.post.deleteMany({ where: { user: { handle: { startsWith: "tst" } } } });
    const [pages, messages, groups, users, prefs] = await Promise.all([
      prisma.page.deleteMany({ where: { handle: { startsWith: "playwright-test-" } } }),
      prisma.message.deleteMany({ where: { content: { startsWith: "Hello from Playwright" } } }),
      // Groups created by messaging-groups.spec (they show in inboxes even when empty, so they must go).
      prisma.conversation.deleteMany({ where: { kind: "GROUP", name: { startsWith: "PW group" } } }),
      prisma.user.deleteMany({ where: { handle: { startsWith: "tst" } } }),
      prisma.notificationPreference.deleteMany({
        where: { user: { handle: { in: ["alice.example", "sam.example"] } } },
      }),
    ]);

    console.log(
      `[teardown] cleaned up — pages: ${pages.count}, messages: ${messages.count}, groups: ${groups.count}, users: ${users.count}, prefs: ${prefs.count}`
    );
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}
