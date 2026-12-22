/**
 * Interactive all-members announcement — PRODUCTION.
 *
 * Usage: npm run announce
 *        npm run announce -- --dry-run   (local database, sends nothing)
 *
 * Subject → title → body → browser preview → recipient CSV → type "send".
 * Every step prints what's next and its commands; :back and :quit work everywhere.
 *
 * Delivery is a Resend Broadcast (see announcement-broadcast.ts), so it doesn't use the
 * daily transactional quota and Resend handles unsubscribes. Builds its own Resend client
 * for the same reason as send-signup-invites.ts.
 */
import { config } from "dotenv";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { render } from "@react-email/components";
import { Resend } from "resend";
import { AnnouncementEmail } from "@/lib/utils/server/email/templates/AnnouncementEmail";
import { sendBroadcast, type Recipient } from "./announcement-broadcast";

const dryRun = process.argv.includes("--dry-run");

// Load env before any app import: prisma.ts throws when DATABASE_URL is unset.
for (const name of dryRun ? [".env", ".env.development", ".env.local"] : [".env", ".env.production"]) {
	const p = resolve(process.cwd(), name);
	if (existsSync(p)) config({ path: p, override: name !== ".env", quiet: true });
}

// ── Terminal ─────────────────────────────────────────────────────────────
class Quit extends Error {}

const rl = createInterface({ input: process.stdin, output: process.stdout });
// Buffers every line from the start, so a multi-line paste into the body isn't dropped.
const lines = rl[Symbol.asyncIterator]();
let cancelled = false;
rl.on("SIGINT", () => {
	cancelled = true;
	rl.close();
});

async function readLine(): Promise<string> {
	try {
		rl.prompt();
	} catch {
		process.stdout.write("> "); // input already ended (piped)
	}
	const { value, done } = await lines.next();
	if (done || cancelled || value.trim() === ":quit") throw new Quit();
	return value;
}

const ask = async () => (await readLine()).trim();

function header(step: number, name: string, next: string, commands: string[]) {
	console.log(`\n━━ Step ${step} of 6 · ${name} ${"━".repeat(Math.max(3, 40 - name.length))}`);
	console.log(`What's next: ${next}`);
	console.log(`Commands   : ${[...commands, ":back", ":quit"].join("  |  ")}\n`);
}

const open = (...args: string[]) => execFile("open", args, () => {});

// ── Wizard ───────────────────────────────────────────────────────────────
const STEP = { subject: 1, title: 2, body: 3, preview: 4, recipients: 5, confirm: 6 } as const;

async function main() {
	const { DATABASE_URL: databaseUrl, RESEND_API_KEY: apiKey } = process.env;
	const from = process.env.EMAIL_FROM || "The Project Library <onboarding@resend.dev>";
	if (!databaseUrl) throw new Error("DATABASE_URL is not set.");
	if (!dryRun && (!apiKey || !process.env.EMAIL_FROM)) {
		throw new Error("RESEND_API_KEY and EMAIL_FROM must be set in .env.production.");
	}
	const resend = dryRun ? null : new Resend(apiKey);
	const database = new URL(databaseUrl).host;

	const { normalizeEmail, validateEmail } = await import("@/lib/validations");
	const { absoluteUrl } = await import("@/lib/utils/server/url");
	const { HOME } = await import("@/lib/const/routes");
	const siteUrl = absoluteUrl(HOME);
	if (!dryRun && new URL(siteUrl).hostname === "localhost") {
		throw new Error("The button would link to localhost. Set APP_BASE_URL in .env.production.");
	}
	const { getAnnouncementRecipients } = await import("@/lib/utils/server/notification-preferences");
	const { prisma } = await import("@/lib/utils/server/prisma");

	// Holds the draft body and the recipient list (personal data), so it's deleted on exit.
	const dir = await mkdtemp(join(tmpdir(), "tpl-announce-"));
	const bodyFile = join(dir, "body.txt");
	const csvFile = join(dir, "recipients.csv");

	const draft = { subject: "", title: "", body: "", replyTo: "" };
	let html = "";
	let text = "";

	const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
	const server = createServer((req, res) => {
		res.setHeader("content-type", "text/html; charset=utf-8");
		if (req.url === "/email") return res.end(html);
		res.end(
			`<meta charset="utf-8"><title>Announcement preview</title>` +
				`<body style="margin:0;font-family:sans-serif">` +
				`<div style="padding:12px 16px;background:#eee">From: ${escapeHtml(from)}<br>` +
				`<b>Subject: ${escapeHtml(draft.subject)}</b></div>` +
				`<iframe src="/email" style="border:0;width:100%;height:85vh"></iframe>`,
		);
	});
	await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
	const previewUrl = `http://localhost:${(server.address() as AddressInfo).port}`;

	async function renderDraft() {
		const paragraphs = draft.body.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
		const email = AnnouncementEmail({ title: draft.title, paragraphs, siteUrl });
		html = await render(email);
		text = await render(email, { plainText: true });
	}

	async function readRecipients(): Promise<{ valid: Recipient[]; invalid: string[] }> {
		const valid = new Map<string, Recipient>();
		const invalid: string[] = [];
		// Email is the first column; names are only there so you can recognise each row.
		for (const row of (await readFile(csvFile, "utf8")).split(/\r?\n/)) {
			const [raw, firstName, lastName] = row.split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
			if (!raw || raw === "email") continue;
			const email = normalizeEmail(raw);
			if (validateEmail(email)) valid.set(email, { email, firstName, lastName });
			else invalid.push(raw);
		}
		return { valid: [...valid.values()], invalid };
	}

	/** Subject and title: one line each, Enter keeps the current value. */
	async function lineStep(field: "subject" | "title"): Promise<boolean> {
		for (;;) {
			if (draft[field]) console.log(`Current: ${draft[field]}\n(Enter keeps it)`);
			const value = await ask();
			if (value === ":back") return false;
			if (value.startsWith(":")) {
				console.log("Unknown command.");
				continue;
			}
			if (value) draft[field] = value;
			if (draft[field]) return true;
			console.log("Required.");
		}
	}

	async function bodyStep(): Promise<boolean> {
		console.log("Type or paste the body. A blank line starts a new paragraph.");
		console.log('Finish with a single "." on its own line. "Love, Laurel" is added for you.');
		if (draft.body) console.log(`\nCurrent:\n${draft.body}\n\n(Enter keeps it; :edit changes it)`);
		const typed: string[] = [];
		for (;;) {
			const line = await readLine();
			const command = line.trim();
			if (command === ":back") return false;
			if (command === ":edit") {
				await writeFile(bodyFile, typed.join("\n") || draft.body);
				open("-t", bodyFile);
				console.log(`Editing ${bodyFile}\nSave the file, then press Enter here.`);
				if ((await ask()) === ":back") return false;
				draft.body = (await readFile(bodyFile, "utf8")).trim();
			} else if (command === "" && !typed.length && draft.body) {
				return true;
			} else if (command !== ".") {
				typed.push(line);
				continue;
			} else {
				draft.body = typed.join("\n").trim() || draft.body;
			}
			if (draft.body) return true;
			console.log("The body is empty.");
		}
	}

	try {
		console.log(
			dryRun
				? "\nDRY RUN — local database, nothing is sent."
				: `\n⚠  PRODUCTION — ${database}. Nothing is sent until you type "send" at step 6.`,
		);

		// Fail on a bad key or database now, not after you've written the email.
		if (resend) {
			const { error } = await resend.segments.list();
			if (error) throw new Error(`Resend: ${error.message} (the API key needs full access, not send-only)`);
		}
		const quote = (v: string | null) => `"${(v ?? "").replace(/[",\r\n]/g, " ")}"`;
		const rows = (await getAnnouncementRecipients()).map((u) => [u.email, u.firstName, u.lastName].map(quote).join(","));
		await writeFile(csvFile, ["email,first_name,last_name", ...rows].join("\n"), { mode: 0o600 });
		console.log(`Exported ${rows.length} recipient(s); you'll review them at step 5.`);

		let step: number = STEP.subject;
		let previewed = false;
		// After the first preview, editing any field comes straight back to it.
		const after = (current: number) => (previewed ? STEP.preview : current + 1);

		for (;;) {
			if (step === STEP.subject) {
				header(1, "Subject line", "the title shown inside the email.", []);
				step = (await lineStep("subject")) ? after(step) : previewed ? STEP.preview : STEP.subject;
			} else if (step === STEP.title) {
				header(2, "Title", "the body.", []);
				step = (await lineStep("title")) ? after(step) : previewed ? STEP.preview : STEP.subject;
			} else if (step === STEP.body) {
				header(3, "Body", "preview it in your browser.", [". (done)", ":edit (open in editor)"]);
				step = (await bodyStep()) ? STEP.preview : previewed ? STEP.preview : STEP.title;
			} else if (step === STEP.preview) {
				previewed = true;
				await renderDraft();
				header(4, "Preview", "Enter to continue to recipients.", [
					":open",
					":subject",
					":title",
					":body",
					":test (email yourself a copy)",
				]);
				console.log(`Preview: ${previewUrl}   (refresh after edits)`);
				console.log("The unsubscribe link only works in the real send.");
				const command = await ask();
				if (command === "") step = STEP.recipients;
				else if (command === ":open") open(previewUrl);
				else if (command === ":subject") step = STEP.subject;
				else if (command === ":title") step = STEP.title;
				else if (command === ":body" || command === ":back") step = STEP.body;
				else if (command === ":test") {
					console.log("Send the test to which address? (Enter cancels)");
					const to = await ask();
					if (!to || to.startsWith(":")) continue;
					if (!resend) {
						console.log("Dry run: test not sent.");
						continue;
					}
					const { error } = await resend.emails.send({ from, to, subject: `[TEST] ${draft.subject}`, html, text });
					console.log(error ? `✗ Test failed: ${error.message}` : `✓ Test sent to ${to}.`);
				} else console.log("Unknown command.");
			} else if (step === STEP.recipients) {
				const { valid, invalid } = await readRecipients();
				header(5, "Recipients", "Enter to review and confirm.", [":open (edit the CSV)", ":reload"]);
				console.log(`${valid.length} recipient(s) from ${database}`);
				console.log(`CSV: ${csvFile}`);
				console.log("Remove any test or bot accounts, save, then :reload. Keep email as the first column.");
				if (invalid.length) console.log(`Skipping invalid: ${invalid.join(", ")}`);
				const command = await ask();
				if (command === "" && valid.length) step = STEP.confirm;
				else if (command === "") console.log("No recipients to send to.");
				else if (command === ":open") open("-t", csvFile);
				else if (command === ":back") step = STEP.preview;
				else if (command !== ":reload") console.log("Unknown command.");
			} else {
				const { valid } = await readRecipients();
				header(6, "Confirm", 'type "send" to email everyone below. This can\'t be undone.', ["send", ":replyto"]);
				console.log(`  Database : ${database}`);
				console.log(`  From     : ${from}`);
				console.log(`  Reply-To : ${draft.replyTo || "(none — replies go to the From address; set with :replyto)"}`);
				console.log(`  Subject  : ${draft.subject}`);
				console.log(`  Title    : ${draft.title}`);
				console.log(`  Preview  : ${previewUrl}`);
				console.log(`  To       : ${valid.length} recipient(s)\n`);
				valid.forEach((r, i) => console.log(`  ${String(i + 1).padStart(3)}. ${r.email}`));
				console.log("");

				const command = await ask();
				if (command === ":back") step = STEP.recipients;
				else if (command === ":replyto") {
					console.log("Reply-To address (Enter clears it):");
					const value = await ask();
					if (!value || validateEmail(value)) draft.replyTo = value;
					else console.log("Not a valid email.");
				} else if (command !== "send") console.log('Nothing sent. Type "send", :back, or :quit.');
				else if (!valid.length) console.log("No recipients to send to.");
				else if (!resend) {
					console.log(`\n✓ Dry run complete: would have sent to ${valid.length}. Nothing was sent.\n`);
					return;
				} else {
					console.log("\nAdding recipients in Resend, then sending. Ctrl+C stops before the send.");
					try {
						await sendBroadcast(
							resend,
							valid,
							{ from, replyTo: draft.replyTo || undefined, subject: draft.subject, html, text },
							{
								isCancelled: () => cancelled,
								onProgress: (done) => process.stdout.write(`\r  ${done}/${valid.length} added`),
							},
						);
						console.log("\n\n✓ Sent. What's next: watch delivery under Broadcasts in the Resend dashboard.\n");
						return;
					} catch (err) {
						if (cancelled) throw new Quit();
						const message = err instanceof Error ? err.message : String(err);
						console.log(`\n\n✗ ${message}`);
						if (message.startsWith("broadcast:")) {
							console.log("Check Broadcasts in the Resend dashboard before sending again.");
						} else console.log('Nothing was broadcast. Type "send" to retry.');
					}
				}
			}
		}
	} finally {
		server.close();
		await rm(dir, { recursive: true, force: true });
		await prisma.$disconnect();
	}
}

main()
	.catch((e) => {
		if (e instanceof Quit) console.log("\n\nStopped. Nothing was broadcast.\n");
		else {
			console.error(`\n✗ ${e instanceof Error ? e.message : e}\n`);
			process.exitCode = 1;
		}
	})
	.finally(() => rl.close());
