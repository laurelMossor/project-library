/**
 * The parts of `npm run telegram:takeover` whose order matters, kept free of Telegram, the
 * database and the process so a test can drive them. The script passes in the real calls.
 */

import { TELEGRAM_SECRET_HEADER } from "../../src/lib/const/telegram";

export type HandBackState = {
	/** The webhook was deleted; only then is there anything to restore. */
	tookOver: boolean;
	/** Highest update_id the local server accepted, if any. */
	lastConfirmed: number | undefined;
	/** Skip the wait for in-flight extractions (terminal closed). */
	quick: boolean;
	/** The local server already exited, taking its extractions with it. */
	serverGone: boolean;
};

export type HandBackSteps = {
	/** Mark updates below `offset` as handled (getUpdates with that offset). */
	confirm: (offset: number) => Promise<unknown>;
	drain: () => Promise<void>;
	restore: () => Promise<void>;
	stopServer: () => void;
	forgetState: () => void;
	log: (...args: unknown[]) => void;
	logError: (...args: unknown[]) => void;
};

/**
 * Hand the bot back. Order:
 * 1. Confirm what was relayed. This must come before restore: getUpdates stops working
 *    once a webhook is set, and anything left unconfirmed would be redone by prod.
 * 2. Wait for in-flight extractions, unless the terminal or the server is gone.
 * 3. Restore the saved webhook.
 * The local server is stopped last, whatever happened. `ok` is false when restore failed.
 */
export async function handBack(reason: string, state: HandBackState, steps: HandBackSteps): Promise<{ ok: boolean }> {
	try {
		if (!state.tookOver) {
			steps.log(`\n${reason} — stopped before taking the bot; nothing to hand back.`);
			steps.forgetState();
			return { ok: true };
		}
		steps.log(`\n${reason} — handing the bot back…`);
		if (state.lastConfirmed !== undefined) await steps.confirm(state.lastConfirmed + 1).catch(() => {});
		if (!state.quick && !state.serverGone) await steps.drain().catch((err) => steps.logError("drain:", err));
		await steps.restore();
		return { ok: true };
	} catch (err) {
		steps.logError("⚠️ Restore failed:", err instanceof Error ? err.message : err);
		steps.logError("   Run: npm run telegram:takeover -- --restore");
		return { ok: false };
	} finally {
		steps.stopServer();
	}
}

/**
 * Does the live site accept our TELEGRAM_WEBHOOK_SECRET? Restoring registers the bot with
 * the local secret, so if Vercel's differs, every message after hand-back gets a 401 and
 * intake silently stops. An empty update is safe to send: the route checks the secret,
 * finds no message, and answers 200 without saving or replying.
 */
export async function checkProdAcceptsSecret(url: string, secret: string, fetchImpl: typeof fetch = fetch): Promise<void> {
	let res: Response;
	try {
		res = await fetchImpl(url, {
			method: "POST",
			headers: { "Content-Type": "application/json", [TELEGRAM_SECRET_HEADER]: secret },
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
