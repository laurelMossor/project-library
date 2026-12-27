/**
 * Refuse to run local code against prod unless this branch's migrations exactly
 * match what prod has applied.
 *
 * `prisma migrate status` isn't enough: it exits 0 when prod has migrations this
 * branch lacks, and that's the dangerous direction (an older client reading a newer
 * schema). So compare the migration folder names against prod's `_prisma_migrations`
 * directly. The query is a read-only select.
 */
import { readdirSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { Pool } from "pg";

export type MigrationDiff = { missingOnProd: string[]; missingLocally: string[] };

/** Pure set comparison, exported for tests. */
export function diffMigrations(local: string[], applied: string[]): MigrationDiff {
	const appliedSet = new Set(applied);
	const localSet = new Set(local);
	return {
		missingOnProd: local.filter((m) => !appliedSet.has(m)).sort(),
		missingLocally: applied.filter((m) => !localSet.has(m)).sort(),
	};
}

/** Migration folder names on this branch (each folder holding a migration.sql). */
export function localMigrations(root = process.cwd()): string[] {
	const dir = resolve(root, "prisma/migrations");
	return readdirSync(dir, { withFileTypes: true })
		.filter((d) => d.isDirectory() && existsSync(resolve(dir, d.name, "migration.sql")))
		.map((d) => d.name);
}

async function appliedMigrations(connectionString: string): Promise<string[]> {
	const pool = new Pool({ connectionString, max: 1 });
	try {
		const { rows } = await pool.query<{ migration_name: string }>(
			"SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL",
		);
		return rows.map((r) => r.migration_name);
	} finally {
		await pool.end();
	}
}

/** Throws (with the differences listed) unless local and prod migrations match exactly. */
export async function assertMigrationsMatchProd(): Promise<void> {
	const connectionString = process.env.DIRECT_URL || process.env.DATABASE_URL;
	if (!connectionString) throw new Error("No DIRECT_URL/DATABASE_URL loaded — can't check prod migrations.");

	const diff = diffMigrations(localMigrations(), await appliedMigrations(connectionString));
	if (diff.missingOnProd.length === 0 && diff.missingLocally.length === 0) return;

	const lines = ["This branch's migrations don't match prod, so local code could misread prod data."];
	if (diff.missingOnProd.length) lines.push("  On this branch, not on prod:", ...diff.missingOnProd.map((m) => `    ${m}`));
	if (diff.missingLocally.length) lines.push("  On prod, not on this branch:", ...diff.missingLocally.map((m) => `    ${m}`));
	lines.push("Run this from a branch that matches what's deployed.");
	throw new Error(lines.join("\n"));
}
