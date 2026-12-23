// ⚠️ SERVER-ONLY: the write side of the email channel.
//
// Producers (the activity dispatcher + the message-send route) enqueue one row per recipient identity;
// the scheduled flush (email-flush.ts) is the single consumer. No preference check happens here — the
// flush is authoritative, so a preference or read change inside the window is still honored, and enqueue
// stays a cheap insert that never blocks the triggering action. The in-app bell / inbox fire separately.

import { NotificationCategory, EmailSourceType } from "@prisma/client";
import { prisma } from "./prisma";

export type EmailOutboxEntry = {
	recipientUserId: string;
	contextPageId: string | null;
	category: NotificationCategory;
	sourceType: EmailSourceType;
	sourceId: string;
};

/**
 * Enqueue pending email rows. No-op on empty, and when EMAIL_OUTBOX_DISABLED=1: set by
 * `npm run dev:remote`, so local code on prod data can't queue mail that prod's flush
 * would then send to real people.
 */
export async function enqueueEmails(entries: EmailOutboxEntry[]): Promise<void> {
	if (entries.length === 0) return;
	if (process.env.EMAIL_OUTBOX_DISABLED === "1") {
		console.log(`[email-outbox] disabled: skipped ${entries.length} queued email(s)`);
		return;
	}
	await prisma.emailOutbox.createMany({ data: entries });
}
