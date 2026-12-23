/**
 * Point the real Poster Catcher bot at your laptop for a while.
 *
 * While this runs, messages to PLEvents_bot are handled by your LOCAL code (on prod
 * data, via the dev:remote server) instead of the live site. Ctrl-C hands the bot back.
 *
 * Usage:
 *   npm run telegram:takeover              # take over; Ctrl-C to hand back
 *   npm run telegram:takeover -- --restore # hand back by hand (after a hard kill)
 *
 * How: save the prod webhook → start dev:remote → delete the webhook → long-poll
 * getUpdates and POST each update to the local webhook route. On exit: confirm the
 * last update (so prod never redoes it), wait for in-flight extraction, restore the
 * saved webhook. If this dies hard, Telegram keeps messages for 24h; run --restore.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadEnv } from "./lib/env";
import { startRemoteServer, type RemoteServer } from "./lib/remote-server";
import {
	DEFAULT_ALLOWED_UPDATES,
	WEBHOOK_PATH,
	deleteWebhook,
	getUpdates,
	getWebhookInfo,
	setWebhook,
	webhookUrl,
} from "./lib/telegram-webhook";

const STATE_FILE = resolve(".telegram-takeover.json");
const DRAIN_MS = 60_000; // matches the webhook route's maxDuration

type State = { url: string; allowedUpdates: string[]; startedAt: string };

loadEnv("production");

function readState(): State | null {
	return existsSync(STATE_FILE) ? (JSON.parse(readFileSync(STATE_FILE, "utf8")) as State) : null;
}

/**
 * Does the live site accept our TELEGRAM_WEBHOOK_SECRET? Restoring registers the bot with
 * the local secret, so if Vercel's differs, every message after hand-back gets a 401 and
 * intake silently stops. An empty update is safe to send: the route checks the secret,
 * finds no message, and answers 200 without saving or replying.
 */
async function checkProdAcceptsSecret(url: string, secret: string): Promise<void> {
	let res: Response;
	try {
		res = await fetch(url, {
			method: "POST",
			headers: { "Content-Type": "application/json", "x-telegram-bot-api-secret-token": secret },
			body: "{}",
			signal: AbortSignal.timeout(15_000),
		});
	} catch (err) {
		throw new Error(`Couldn't reach the live webhook to check the secret (${err instanceof Error ? err.message : err}).`);
	}
	if (res.status === 401) {
		throw new Error(
			"The live site rejected the local TELEGRAM_WEBHOOK_SECRET. It differs from Vercel's, is unset there, " +
				"or the URL is behind deployment protection. Fix .env.production to match before taking over.",
		);
	}
	if (!res.ok) throw new Error(`Couldn't verify the secret: the live webhook answered ${res.status}.`);
}

async function restore(): Promise<void> {
	const state = readState();
	const url = state?.url ?? (process.env.APP_BASE_URL ? webhookUrl(process.env.APP_BASE_URL) : null);
	if (!url) throw new Error("No saved webhook and no APP_BASE_URL — can't tell where to restore to.");
	await setWebhook(url, state?.allowedUpdates ?? DEFAULT_ALLOWED_UPDATES);
	rmSync(STATE_FILE, { force: true });
	const info = await getWebhookInfo();
	console.log(`✓ Bot handed back to the live site: ${info.url} (pending: ${info.pending_update_count})`);
	// Re-registering used the local secret; say so loudly if the live site doesn't share it.
	try {
		await checkProdAcceptsSecret(url, process.env.TELEGRAM_WEBHOOK_SECRET ?? "");
	} catch (err) {
		console.error(`⚠️ ${err instanceof Error ? err.message : err}`);
		console.error("   Until that's fixed, the live site rejects every bot message. Set the matching secret, then run --restore again.");
		process.exitCode = 1;
	}
}

/** Wait (up to DRAIN_MS) for submissions captured during the takeover to leave PENDING. */
async function drain(startedAt: Date): Promise<void> {
	const { countPendingSubmissionsSince } = await import("../src/lib/utils/server/event-submission");
	const deadline = Date.now() + DRAIN_MS;
	let announced = false;
	while (Date.now() < deadline) {
		const pending = await countPendingSubmissionsSince(startedAt);
		if (pending === 0) return;
		if (!announced) {
			console.log(`… waiting for ${pending} extraction(s) to finish (up to ${DRAIN_MS / 1000}s)`);
			announced = true;
		}
		await new Promise((r) => setTimeout(r, 2000));
	}
	console.log("⚠️ Gave up waiting; those submissions may stay PENDING. Check /admin/submissions.");
}

async function main() {
	if (process.argv.includes("--restore")) {
		await restore();
		return;
	}

	const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
	if (!secret) throw new Error("TELEGRAM_WEBHOOK_SECRET is not set.");

	// 1. Save where the bot points now. No webhook means a takeover is already running or
	//    an earlier one died before restoring — don't guess, ask for --restore.
	const info = await getWebhookInfo();
	if (!info.url) {
		throw new Error("The bot has no webhook set (an earlier takeover may not have finished). Run: npm run telegram:takeover -- --restore");
	}
	// Restoring re-registers with the local secret, so make sure the live site shares it first.
	await checkProdAcceptsSecret(info.url, secret);
	const startedAt = new Date();
	const state: State = {
		url: info.url,
		allowedUpdates: info.allowed_updates?.length ? info.allowed_updates : DEFAULT_ALLOWED_UPDATES,
		startedAt: startedAt.toISOString(),
	};
	writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));

	let server: RemoteServer | null = null;
	let stopServer: () => void = () => {}; // set as soon as next dev spawns, so Ctrl-C mid-startup can't orphan it
	let tookOver = false; // true once the webhook is deleted; only then is there anything to restore
	let running = true;
	let lastConfirmed: number | undefined; // highest update_id the local server accepted
	let stopping: Promise<void> | null = null;

	// `quick` skips the wait for in-flight extractions: the terminal is gone (SIGHUP), or the
	// local server already exited and took them with it.
	const shutdown = (reason: string, { quick = false } = {}) => {
		if (stopping) {
			console.log("Already handing back — please wait. (Hard kill? run --restore after.)");
			return stopping;
		}
		running = false;
		stopping = (async () => {
			try {
				if (!tookOver) {
					console.log(`\n${reason} — stopped before taking the bot; nothing to hand back.`);
					rmSync(STATE_FILE, { force: true });
					return;
				}
				console.log(`\n${reason} — handing the bot back…`);
				// Confirm what we took, so the live site doesn't process it a second time. This
				// must come before restore: getUpdates stops working once a webhook is set.
				if (lastConfirmed !== undefined) await getUpdates(lastConfirmed + 1, 0).catch(() => {});
				const serverGone = !server || server.child.exitCode !== null;
				if (!quick && !serverGone) await drain(startedAt).catch((err) => console.error("drain:", err));
				await restore();
			} catch (err) {
				console.error("⚠️ Restore failed:", err instanceof Error ? err.message : err);
				console.error("   Run: npm run telegram:takeover -- --restore");
				process.exitCode = 1;
			} finally {
				stopServer();
				process.exit();
			}
		})();
		return stopping;
	};
	process.on("SIGINT", () => shutdown("Ctrl-C"));
	process.on("SIGTERM", () => shutdown("Stopped"));
	// Terminal closed. next dev runs detached, so it never gets this itself; stop it here.
	process.on("SIGHUP", () => shutdown("Terminal closed", { quick: true }));
	// Writing to a closed terminal raises EPIPE/EIO; swallow it so the hand-back finishes.
	process.stdout.on("error", () => {});
	process.stderr.on("error", () => {});
	process.on("uncaughtException", (err) => {
		try {
			console.error(err);
		} catch {
			// no terminal to write to
		}
		shutdown("Crashed");
	});

	// 2. Local code on prod data (includes the migration guard). Fails before the bot is touched.
	try {
		server = await startRemoteServer({ onSpawn: (stop) => (stopServer = stop) });
	} catch (err) {
		rmSync(STATE_FILE, { force: true });
		throw err;
	}
	if (!running) return; // Ctrl-C while the server was starting
	server.child.on("exit", () => shutdown("The local server exited", { quick: true }));
	const target = `http://localhost:${server.port}${WEBHOOK_PATH}`;

	// From here on the bot may be ours, so any error hands it back instead of just exiting.
	try {
		// 3. Take the bot.
		tookOver = true; // before the call: if Ctrl-C lands mid-delete, restoring is still the safe move
		await deleteWebhook();
		console.log(`\n📡 Takeover on. Messages to the bot now go to ${target}`);
		console.log("   Ctrl-C to hand the bot back to the live site.\n");

		// 4. Relay.
		while (running) {
			let updates;
			try {
				updates = await getUpdates(lastConfirmed === undefined ? undefined : lastConfirmed + 1, 25);
			} catch (err) {
				if (!running) break; // our own shutdown cut the long poll short
				console.error("getUpdates:", err instanceof Error ? err.message : err);
				await new Promise((r) => setTimeout(r, 3000));
				continue;
			}
			for (const update of updates) {
				if (!running) break;
				try {
					const res = await fetch(target, {
						method: "POST",
						headers: { "Content-Type": "application/json", "x-telegram-bot-api-secret-token": secret },
						body: JSON.stringify(update),
						signal: AbortSignal.timeout(30_000),
					});
					if (!res.ok) throw new Error(`local webhook answered ${res.status}`);
					lastConfirmed = update.update_id;
					console.log(`→ relayed update ${update.update_id} from ${update.message?.from?.id ?? "channel"} (${new Date().toLocaleTimeString()})`);
				} catch (err) {
					// Leave it unconfirmed: it's retried on the next poll, or goes to the live site after restore.
					console.error(`✗ update ${update.update_id} not delivered:`, err instanceof Error ? err.message : err);
					await new Promise((r) => setTimeout(r, 3000));
					break;
				}
			}
		}
	} catch (err) {
		console.error(err instanceof Error ? err.message : err);
		process.exitCode = 1;
		await shutdown("Crashed");
	}
}

main().catch((err) => {
	console.error(err instanceof Error ? err.message : err);
	process.exit(1);
});
