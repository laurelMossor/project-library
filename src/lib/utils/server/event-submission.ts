// ⚠️ SERVER-ONLY: Poster Catcher submission queries
// Do not import in client components! The staging store is read/written only by the
// superadmin review surface + the Telegram intake pipeline.

import { prisma } from "./prisma";
import { AttachmentTarget, type EventSubmission, type EventSubmissionStatus, type Image, type Prisma } from "@prisma/client";
import { parseFutureEventDate } from "../event-date";
import { attachImage, storeImage } from "./image-attachment";
import type { ImageBytes } from "./storage";
import { DomainError } from "./domain-error";
import type { SubmissionEdits } from "@/lib/types/event-submission";

/** A submission plus its poster image url, as the review surface consumes it. */
export type SubmissionWithImage = EventSubmission & { rawImage: { url: string } | null };

/** Fields the Telegram intake captures for a fresh PENDING submission. */
export type SubmissionCreateInput = {
	submitterTelegramId: string;
	sourceUrl?: string | null;
	rawCaption?: string | null;
	rawImageId?: string | null;
	errorNote?: string | null;
};

/**
 * Store a poster as the Poster Catcher author's image, so the operator can attach it to an event
 * later (attaching requires ownership). The author is checked before `getBytes` runs, so nothing
 * is downloaded or cropped when it's unset. Null: `getBytes` had nothing.
 */
export async function storePosterImage(
	getBytes: () => Promise<ImageBytes | null>,
): Promise<{ image: Image } | { error: string } | { skipped: string } | null> {
	const authorUserId = process.env.POSTER_CATCHER_AUTHOR_USER_ID;
	if (!authorUserId) return { skipped: "POSTER_CATCHER_AUTHOR_USER_ID unset — poster not stored" };
	const bytes = await getBytes();
	if (!bytes) return null;
	return storeImage(bytes, { folder: "poster-catcher", uploadedByUserId: authorUserId });
}

/** Stage a freshly captured submission (PENDING). The single write seam for intake. */
export async function createSubmission(input: SubmissionCreateInput): Promise<{ id: string }> {
	return prisma.eventSubmission.create({
		data: {
			status: "PENDING",
			submitterTelegramId: input.submitterTelegramId,
			sourceUrl: input.sourceUrl ?? null,
			rawCaption: input.rawCaption ?? null,
			rawImageId: input.rawImageId ?? null,
			errorNote: input.errorNote ?? null,
		},
		select: { id: true },
	});
}

// Non-terminal states the review queue shows. PUBLISHED/REJECTED are closed out.
const OPEN_STATUSES: EventSubmissionStatus[] = ["PENDING", "READY", "NEEDS_FIX", "FAILED"];

/** List open (non-terminal) submissions, newest first, with poster image url. */
export async function listOpenSubmissions(): Promise<SubmissionWithImage[]> {
	return prisma.eventSubmission.findMany({
		where: { status: { in: OPEN_STATUSES } },
		include: { rawImage: { select: { url: true } } },
		orderBy: { submittedAt: "desc" },
	});
}

export async function getSubmissionById(id: string): Promise<SubmissionWithImage | null> {
	return prisma.eventSubmission.findUnique({
		where: { id },
		include: { rawImage: { select: { url: true } } },
	});
}

/** A submission as extraction reads it: with its poster's path too, to read a dev upload from disk. */
export async function getSubmissionForExtraction(id: string) {
	return prisma.eventSubmission.findUnique({
		where: { id },
		include: { rawImage: { select: { url: true, path: true } } },
	});
}

/** Save what extraction found (or why it couldn't): status, fields, note, poster. */
export async function saveExtractionOutcome(id: string, data: Prisma.EventSubmissionUncheckedUpdateInput): Promise<void> {
	await prisma.eventSubmission.update({ where: { id }, data });
}

/** How many submissions captured since `since` are still waiting on extraction (PENDING). */
export async function countPendingSubmissionsSince(since: Date): Promise<number> {
	return prisma.eventSubmission.count({ where: { status: "PENDING", submittedAt: { gte: since } } });
}

/**
 * Apply operator edits and recompute status from the date gate: a valid future date →
 * READY, otherwise NEEDS_FIX. Never touches terminal rows (PUBLISHED/REJECTED). This is
 * how a NEEDS_FIX/FAILED near-miss becomes materializable once a date is filled in.
 */
export async function applySubmissionEdits(id: string, edits: SubmissionEdits): Promise<SubmissionWithImage | null> {
	const current = await prisma.eventSubmission.findUnique({ where: { id }, select: { status: true } });
	if (!current) return null;
	if (current.status === "PUBLISHED" || current.status === "REJECTED") return getSubmissionById(id);

	const hasDateEdit = edits.eventDate !== undefined;
	const { date, isFuture } = parseFutureEventDate(edits.eventDate);

	// Recompute status only when the date changed; otherwise keep the current open status.
	const status: EventSubmissionStatus | undefined = hasDateEdit ? (isFuture ? "READY" : "NEEDS_FIX") : undefined;

	await prisma.eventSubmission.update({
		where: { id },
		data: {
			...(edits.title !== undefined ? { title: edits.title } : {}),
			...(edits.content !== undefined ? { content: edits.content } : {}),
			...(hasDateEdit ? { eventDate: isFuture ? date : null } : {}),
			...(edits.eventTimezone !== undefined ? { eventTimezone: edits.eventTimezone } : {}),
			...(edits.location !== undefined ? { location: edits.location } : {}),
			...(edits.latitude !== undefined ? { latitude: edits.latitude } : {}),
			...(edits.longitude !== undefined ? { longitude: edits.longitude } : {}),
			...(edits.tags !== undefined ? { tags: edits.tags } : {}),
			...(status ? { status } : {}),
			...(hasDateEdit && !isFuture
				? { errorNote: "No valid future date — add one to publish." }
				: status === "READY"
					? { errorNote: null }
					: {}),
		},
	});
	return getSubmissionById(id);
}

/** Mark a submission rejected (terminal). Returns false when there is no such submission. */
export async function rejectSubmission(id: string): Promise<boolean> {
	const { count } = await prisma.eventSubmission.updateMany({
		where: { id },
		data: { status: "REJECTED", reviewedAt: new Date() },
	});
	return count > 0;
}

/**
 * Finalize an approved submission against a just-created Event: attach the captured poster and
 * mark the submission PUBLISHED (terminal). Runs server-side on the trusted superadmin path, so
 * the attach bypasses the session-ownership check on POST /api/image-attachments — the poster
 * Image is owned by the Poster Catcher author account, which need not be the approving operator.
 *
 * Idempotent: a submission already PUBLISHED is returned untouched, and the poster is attached
 * only if it isn't already, so a retry can't double-attach or clobber terminal bookkeeping.
 */
export async function materializeSubmission(id: string, eventId: string): Promise<SubmissionWithImage | null> {
	const submission = await prisma.eventSubmission.findUnique({
		where: { id },
		select: { status: true, rawImageId: true },
	});
	if (!submission) return null;
	// Already finalized — no-op so a retry can't re-attach or overwrite the terminal row.
	if (submission.status === "PUBLISHED") return getSubmissionById(id);

	// Guard against marking a submission published against a phantom event id.
	const event = await prisma.event.findUnique({ where: { id: eventId }, select: { id: true } });
	if (!event) throw new DomainError(`Event ${eventId} not found`, "not_found");

	if (submission.rawImageId) {
		const existing = await prisma.imageAttachment.findFirst({
			where: { type: AttachmentTarget.EVENT, targetId: eventId, imageId: submission.rawImageId },
			select: { id: true },
		});
		if (!existing) {
			await attachImage(submission.rawImageId, AttachmentTarget.EVENT, eventId);
		}
	}

	await prisma.eventSubmission.update({
		where: { id },
		data: { status: "PUBLISHED", publishedEventId: eventId, reviewedAt: new Date() },
	});
	return getSubmissionById(id);
}
