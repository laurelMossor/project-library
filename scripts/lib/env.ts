/**
 * The one place that knows which env files a script, prisma.config.ts or the seed reads,
 * and in what order (later files override earlier ones):
 *
 *   development  .env → .env.development → .env.local
 *   production   .env → .env.production
 *
 * Production skips .env.local on purpose: its job is pointing things at your laptop, and
 * a prod run must never pick that up.
 *
 * `next dev` always reads `.env.development`, whatever NODE_ENV says, but it never
 * overwrites a variable that's already in process.env. So loading "production" here
 * before spawning `next dev` is how a local server gets the prod values.
 */
import { config } from "dotenv";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

export type EnvMode = "development" | "production";

/** The env files a mode reads, in load order. */
export function envFilesFor(mode: EnvMode): string[] {
	return mode === "production" ? [".env", ".env.production"] : [".env", ".env.development", ".env.local"];
}

/**
 * Load a mode's env files from `root` (default: the working directory). With no mode, it
 * follows NODE_ENV: "production" means production, anything else (test included) means
 * development. Returns the mode used and the files that were missing.
 */
export function loadEnv(mode?: EnvMode, root = process.cwd()): { mode: EnvMode; missing: string[] } {
	const resolved: EnvMode = mode ?? (process.env.NODE_ENV === "production" ? "production" : "development");
	const missing: string[] = [];
	for (const name of envFilesFor(resolved)) {
		const p = resolve(root, name);
		if (existsSync(p)) config({ path: p, override: name !== ".env", quiet: true });
		else missing.push(name);
	}
	return { mode: resolved, missing };
}

/** Host of a postgres connection string, for banners and guards. Never prints credentials. */
export function dbHost(connectionString: string | undefined): string | null {
	if (!connectionString) return null;
	try {
		return new URL(connectionString).hostname;
	} catch {
		return null;
	}
}

/** A local host, or none. `new URL(...).hostname` keeps IPv6 brackets ("[::1]"), so they're dropped first. */
export function isLocalHost(host: string | null): boolean {
	const bare = host?.replace(/^\[(.*)\]$/, "$1");
	return !bare || bare === "localhost" || bare === "127.0.0.1" || bare === "::1";
}
