/**
 * Start `next dev` with the local code on PROD data (prod DB + Supabase storage).
 * Used by `npm run dev:remote` and `npm run telegram:takeover`.
 *
 * Guards: refuses a localhost DB, and refuses unless this branch's migrations
 * exactly match prod's. Email (sent and queued) is off unless asked for.
 */
import { spawn, type ChildProcess } from "node:child_process";
import net from "node:net";
import { resolve } from "node:path";
import { loadEnv, dbHost, isLocalHost } from "./env";
import { assertMigrationsMatchProd } from "./prod-guard";

export type RemoteServer = { port: number; child: ChildProcess; stop: () => void };

/** First free port at or after `start`. Picking it ourselves means we never probe a stray dev server. */
async function freePort(start: number): Promise<number> {
	for (let port = start; port < start + 50; port++) {
		const free = await new Promise<boolean>((done) => {
			const srv = net.createServer();
			srv.once("error", () => done(false));
			srv.listen(port, () => srv.close(() => done(true)));
		});
		if (free) return port;
	}
	throw new Error(`No free port in ${start}–${start + 49}.`);
}

/** Wait until our own child answers on `port` (any HTTP response counts), or fail if it exits. */
async function waitForServer(child: ChildProcess, port: number, timeoutMs = 90_000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (child.exitCode !== null) throw new Error("next dev exited before it was ready.");
		try {
			await fetch(`http://localhost:${port}/`, { signal: AbortSignal.timeout(5000) });
			return;
		} catch {
			await new Promise((r) => setTimeout(r, 1000));
		}
	}
	throw new Error(`next dev didn't respond on :${port} within ${timeoutMs / 1000}s.`);
}

/**
 * Load prod env, run the guards, and start `next dev` with that env.
 * `next dev` loads .env.development itself but never overwrites a variable that's
 * already set, so the prod values (and the blanks below) win.
 */
export async function startRemoteServer(
	opts: { email?: boolean; onSpawn?: (stop: () => void) => void } = {},
): Promise<RemoteServer> {
	loadEnv("production");

	const host = dbHost(process.env.DATABASE_URL);
	if (isLocalHost(host)) throw new Error("DATABASE_URL points at localhost — .env.production didn't load.");
	await assertMigrationsMatchProd();

	// Blank (not delete) the risky values, so next dev can't fill them back in from .env.development.
	const env: NodeJS.ProcessEnv = {
		...process.env,
		NODE_ENV: "production", // keeps the dev signup bypass off; webhook secret check fails closed
		MAINTENANCE_MODE: "0",
		DEV_SIGNUP_BYPASS_SECRET: "",
		NOTION_KEY: "",
		SEED_ADMIN_PASSWORD: "",
	};
	if (!opts.email) {
		// Both email paths: direct sends (the email module logs instead of sending) and
		// notification emails, which would otherwise be queued for prod's flush to send.
		env.RESEND_API_KEY = "";
		env.EMAIL_OUTBOX_DISABLED = "1";
	}

	const port = await freePort(3000);
	console.log(
		"\n" +
			"  ⚠️  LOCAL CODE ON PROD DATA\n" +
			`  db: ${host} · email: ${opts.email ? "ON — real users get mail" : "off (nothing sent or queued; in-app notifications still appear)"}\n` +
			`  http://localhost:${port}\n`,
	);

	const child = spawn(resolve("node_modules/.bin/next"), ["dev", "-p", String(port)], {
		env,
		stdio: "inherit",
		detached: true, // own process group, so stop() takes next's workers with it
	});

	const stop = () => {
		if (child.exitCode === null && child.pid) {
			try {
				process.kill(-child.pid, "SIGTERM");
			} catch {
				// already gone
			}
		}
	};

	opts.onSpawn?.(stop);
	try {
		await waitForServer(child, port);
	} catch (err) {
		stop();
		throw err;
	}
	return { port, child, stop };
}
