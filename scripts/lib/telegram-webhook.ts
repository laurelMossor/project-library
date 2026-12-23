/**
 * Telegram Bot API calls the operator scripts share: registering, clearing, and
 * inspecting the Poster Catcher webhook, plus long polling for takeover.
 * Reads TELEGRAM_BOT_TOKEN / TELEGRAM_WEBHOOK_SECRET from the loaded env.
 */

export const WEBHOOK_PATH = "/api/telegram/webhook";
export const DEFAULT_ALLOWED_UPDATES = ["message", "channel_post"];

export type WebhookInfo = { url: string; allowed_updates?: string[]; pending_update_count: number };
export type TelegramUpdate = { update_id: number; message?: { from?: { id: number } }; channel_post?: unknown };

function token(): string {
	const t = process.env.TELEGRAM_BOT_TOKEN;
	if (!t) throw new Error("TELEGRAM_BOT_TOKEN is not set.");
	return t;
}

async function call<T>(method: string, body?: Record<string, unknown>, timeoutMs = 15_000): Promise<T> {
	const res = await fetch(`https://api.telegram.org/bot${token()}/${method}`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: body ? JSON.stringify(body) : undefined,
		signal: AbortSignal.timeout(timeoutMs),
	});
	const json = (await res.json()) as { ok: boolean; result: T; description?: string };
	if (!json.ok) throw new Error(`Telegram ${method} failed: ${json.description ?? res.status}`);
	return json.result;
}

/** Normalize a bare origin or full URL to the webhook path. */
export function webhookUrl(base: string): string {
	const trimmed = base.replace(/\/+$/, "");
	return trimmed.endsWith(WEBHOOK_PATH) ? trimmed : `${trimmed}${WEBHOOK_PATH}`;
}

export function getWebhookInfo(): Promise<WebhookInfo> {
	return call<WebhookInfo>("getWebhookInfo");
}

export async function setWebhook(url: string, allowedUpdates: string[] = DEFAULT_ALLOWED_UPDATES): Promise<void> {
	const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
	if (!secret) throw new Error("TELEGRAM_WEBHOOK_SECRET is not set — refusing to register an unverified webhook.");
	await call("setWebhook", { url, secret_token: secret, allowed_updates: allowedUpdates });
}

/** Clears the webhook. Pending updates are kept, so nothing sent in the meantime is lost. */
export async function deleteWebhook(): Promise<void> {
	await call("deleteWebhook", { drop_pending_updates: false });
}

/** Long poll for updates. Only works while no webhook is set. */
export function getUpdates(offset: number | undefined, timeoutSec: number): Promise<TelegramUpdate[]> {
	return call<TelegramUpdate[]>(
		"getUpdates",
		{ offset, timeout: timeoutSec, allowed_updates: DEFAULT_ALLOWED_UPDATES },
		(timeoutSec + 10) * 1000,
	);
}
