/**
 * The Resend side of `npm run announce`: make a segment hold exactly the given recipients,
 * then broadcast to it. Separate from the prompts so it can be tested with a fake client.
 */
import type { Resend } from "resend";

export interface Recipient {
	email: string;
	firstName?: string | null;
	lastName?: string | null;
}

export interface Broadcast {
	from: string;
	replyTo?: string;
	subject: string;
	html: string;
	text: string;
}

export const SEGMENT_NAME = "Announcement (npm run announce)";

// Resend rate-limits per second; same pacing as send-signup-invites.ts.
const DELAY_MS = 600;

type ResendResult<T> = { data: T | null; error: { message: string } | null };

async function call<T>(step: string, request: () => Promise<ResendResult<T>>, delayMs: number): Promise<T> {
	await new Promise((r) => setTimeout(r, delayMs));
	const { data, error } = await request();
	if (error || !data) throw new Error(`${step}: ${error?.message ?? "no response"}`);
	return data;
}

/** Every contact email already in Resend, lowercased. */
async function existingContacts(resend: Resend, delayMs: number): Promise<Set<string>> {
	const emails = new Set<string>();
	let after: string | undefined;
	for (;;) {
		const page = await call("list contacts", () => resend.contacts.list({ limit: 100, after }), delayMs);
		for (const contact of page.data) emails.add(contact.email.toLowerCase());
		if (!page.has_more) return emails;
		after = page.data.at(-1)?.id;
	}
}

/**
 * Throws before broadcasting if any recipient can't be added. Safe to run again: the segment
 * is rebuilt from scratch each time (deleting a segment keeps its contacts).
 */
export async function sendBroadcast(
	resend: Resend,
	recipients: Recipient[],
	broadcast: Broadcast,
	options: { isCancelled?: () => boolean; onProgress?: (done: number) => void; delayMs?: number } = {},
): Promise<void> {
	const { isCancelled = () => false, onProgress = () => {}, delayMs = DELAY_MS } = options;
	const stopIfCancelled = () => {
		if (isCancelled()) throw new Error("Cancelled");
	};

	const segments = await call("list segments", () => resend.segments.list(), delayMs);
	for (const old of segments.data.filter((s) => s.name === SEGMENT_NAME)) {
		await call("remove old segment", () => resend.segments.remove(old.id), delayMs);
	}
	const { id: segmentId } = await call("create segment", () => resend.segments.create({ name: SEGMENT_NAME }), delayMs);
	const known = await existingContacts(resend, delayMs);

	for (const [i, { email, firstName, lastName }] of recipients.entries()) {
		stopIfCancelled();
		// An existing contact is only added to the segment: writing to it could re-subscribe someone.
		await call(
			email,
			() =>
				known.has(email.toLowerCase())
					? resend.contacts.segments.add({ email, segmentId })
					: resend.contacts.create({
							email,
							firstName: firstName ?? undefined,
							lastName: lastName ?? undefined,
							segments: [{ id: segmentId }],
						}),
			delayMs,
		);
		onProgress(i + 1);
	}

	stopIfCancelled();
	await call(
		"broadcast",
		() => resend.broadcasts.create({ ...broadcast, segmentId, name: broadcast.subject, send: true }),
		delayMs,
	);
}
