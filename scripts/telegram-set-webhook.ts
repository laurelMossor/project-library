/**
 * Register (or clear) the Poster Catcher Telegram webhook. One-time after deploy.
 *
 * Usage:
 *   npm run telegram:webhook -- https://your-app.example.com
 *   npm run telegram:webhook -- --delete        # remove the webhook
 *
 * Requires (see .env / .env.development / .env.local):
 *   TELEGRAM_BOT_TOKEN      — the bot token from BotFather
 *   TELEGRAM_WEBHOOK_SECRET — the secret Telegram echoes back on every call (verified by the route)
 *
 * The deployed URL should point at /api/telegram/webhook; this script appends that path
 * if you pass a bare origin.
 */
import { loadEnv } from "./lib/env";
import { deleteWebhook, setWebhook, webhookUrl } from "./lib/telegram-webhook";

loadEnv("development");

async function main() {
	const arg = process.argv[2]?.trim();

	if (arg === "--delete") {
		await deleteWebhook();
		console.log("Webhook deleted.");
		return;
	}

	if (!arg) {
		console.error("Usage: npm run telegram:webhook -- <https://your-app-url> | --delete");
		process.exit(1);
	}

	const url = webhookUrl(arg);
	await setWebhook(url);
	console.log("Registered:", url);
}

main().catch((err) => {
	console.error(err instanceof Error ? err.message : err);
	process.exit(1);
});
