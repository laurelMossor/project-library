/**
 * Runs the invite-signup backfill (the marked section of its migration) against rows shaped like
 * the cases that used to collide or mis-flag, then rolls the transaction back. Global setup calls
 * this after truncate, before seed, on the local database only.
 */
import { readFileSync } from "fs";
import { resolve } from "path";
import type { Pool } from "pg";

const MIGRATION = resolve(
	process.cwd(),
	"prisma/migrations/20261022120000_page_email_invite_signup_link/migration.sql",
);

function backfillSql(): string {
	const file = readFileSync(MIGRATION, "utf8");
	const start = file.indexOf("-- BACKFILL START");
	const end = file.indexOf("-- BACKFILL END");
	if (start < 0 || end < start) throw new Error("Invite backfill markers missing from the migration.");
	return file.slice(start, end);
}

export async function assertInviteBackfill(pool: Pool): Promise<void> {
	const client = await pool.connect();
	try {
		await client.query("BEGIN");
		await client.query(`
			INSERT INTO "users" (id, email, "passwordHash", handle, "contentVisibility", "updatedAt")
			VALUES ('bf-user', 'bf-user@example.com', 'x', 'bf-user', 'LISTED', now())
		`);
		await client.query(`
			INSERT INTO "pages" (id, "createdByUserId", name, handle, "contentVisibility", "updatedAt")
			VALUES
				('bf-page-a', 'bf-user', 'Backfill A', 'bf-page-a', 'LISTED', now()),
				('bf-page-b', 'bf-user', 'Backfill B', 'bf-page-b', 'LISTED', now())
		`);

		const t0 = new Date("2026-01-01T00:00:00.000Z");
		const plus = (seconds: number) => new Date(t0.getTime() + seconds * 1000);

		// Cancelled row whose mint failed, then a resend 5s later that minted the only signup.
		await client.query(
			`INSERT INTO "page_email_invites"
				(id, "pageId", "invitedById", email, role, "cancelledAt", "createdAt")
			 VALUES ($1, 'bf-page-a', 'bf-user', 'new@example.com', 'MEMBER', $2, $2)`,
			["bf-old", t0],
		);
		await client.query(
			`INSERT INTO "page_email_invites"
				(id, "pageId", "invitedById", email, role, "claimedUserId", "claimedAt", "createdAt")
			 VALUES ($1, 'bf-page-a', 'bf-user', 'new@example.com', 'MEMBER', 'bf-user', $2, $2)`,
			["bf-new", plus(5)],
		);
		await client.query(
			`INSERT INTO "signup_invites" (id, email, "tokenHash", "expiresAt", "usedAt", "createdAt")
			 VALUES ('bf-signup', 'new@example.com', 'hash', $1, $1, $1)`,
			[plus(6)],
		);

		// A second page inviting the same address inside the window, with its own signup.
		await client.query(
			`INSERT INTO "page_email_invites"
				(id, "pageId", "invitedById", email, role, "createdAt")
			 VALUES ('bf-other', 'bf-page-b', 'bf-user', 'new@example.com', 'MEMBER', $1)`,
			[plus(1)],
		);
		await client.query(
			`INSERT INTO "signup_invites" (id, email, "tokenHash", "expiresAt", "createdAt")
			 VALUES ('bf-signup-b', 'new@example.com', 'hash-b', $1, $1)`,
			[plus(2)],
		);

		// Later invite to an address that already had an account: claimed, no signup of its own.
		await client.query(
			`INSERT INTO "page_email_invites"
				(id, "pageId", "invitedById", email, role, "claimedUserId", "claimedAt", "createdAt")
			 VALUES ('bf-later', 'bf-page-a', 'bf-user', 'new@example.com', 'MEMBER', 'bf-user', $1, $1)`,
			[plus(60)],
		);

		await client.query(backfillSql());

		const rows = await client.query<{ id: string; signupInviteId: string | null; joinedFromInvite: boolean }>(
			`SELECT id, "signupInviteId", "joinedFromInvite" FROM "page_email_invites" WHERE id LIKE 'bf-%' ORDER BY id`,
		);
		const byId = new Map(rows.rows.map((r) => [r.id, r]));
		const expectRow = (id: string, signupInviteId: string | null, joinedFromInvite: boolean) => {
			const row = byId.get(id);
			if (!row || row.signupInviteId !== signupInviteId || row.joinedFromInvite !== joinedFromInvite) {
				throw new Error(
					`Invite backfill ${id}: expected signup ${signupInviteId} joined ${joinedFromInvite}, got ${JSON.stringify(row)}`,
				);
			}
		};
		expectRow("bf-old", null, false);
		expectRow("bf-new", "bf-signup", true);
		expectRow("bf-other", "bf-signup-b", false);
		expectRow("bf-later", null, false);
	} finally {
		await client.query("ROLLBACK");
		client.release();
	}
}
