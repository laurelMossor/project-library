/**
 * The Resend side of `npm run announce`. Separate from the prompts so it can be tested with
 * a fake client.
 */
import { createHash } from "node:crypto";
import type { Resend } from "resend";

export interface Recipient {
	email: string;
}

export interface Message {
	from: string;
	replyTo?: string;
	subject: string;
	html: string;
	text: string;
}

// Resend's batch endpoint takes up to 100 emails.
const BATCH_SIZE = 100;
// Resend rate-limits per second; same pacing as send-signup-invites.ts.
const DELAY_MS = 600;

/**
 * One separate email per recipient, so nobody sees anyone else's address. Each batch carries an
 * idempotency key built from its contents, so retrying an unchanged send within 24 hours
 * doesn't email anyone twice.
 */
export async function sendAnnouncement(
	resend: Resend,
	recipients: Recipient[],
	message: Message,
	options: { isCancelled?: () => boolean; onProgress?: (sent: number) => void; delayMs?: number } = {},
): Promise<void> {
	const { isCancelled = () => false, onProgress = () => {}, delayMs = DELAY_MS } = options;

	for (let start = 0; start < recipients.length; start += BATCH_SIZE) {
		if (start > 0) await new Promise((r) => setTimeout(r, delayMs));
		if (isCancelled()) throw new Error(`Cancelled after ${start} of ${recipients.length} sent`);

		const batch = recipients.slice(start, start + BATCH_SIZE).map(({ email }) => ({ ...message, to: email }));
		const idempotencyKey = `announce/${createHash("sha256").update(JSON.stringify(batch)).digest("hex")}`;
		const { error } = await resend.batch.send(batch, { idempotencyKey });
		if (error) throw new Error(`${error.message} (${start} of ${recipients.length} sent)`);
		onProgress(start + batch.length);
	}
}
