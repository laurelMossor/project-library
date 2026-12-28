// ⚠️ SERVER-ONLY: This file uses prisma (database client)
// Do not import this in client components! Only use in API routes, server components, or "use server" functions.

import type { Prisma, RsvpStatus } from "@prisma/client";
import { prisma } from "./prisma";
import { getUserById } from "./user";
import { DomainError } from "./domain-error";
import type { SessionContext } from "./session";
import { getViewerContext, requireViewableEvent, viewerFor } from "./visibility";
import { normalizeEmail, validateRsvpData } from "@/lib/validations";
import { getUserDisplayName } from "@/lib/types/user";
import type { RsvpItem, RsvpCreateInput, RsvpCountSummary, ViewerRsvp } from "@/lib/types/rsvp";
import { eventOpenState, type EventOpenState } from "@/lib/utils/event-time";
import { checkRateLimit } from "./rate-limit";
import { eventEmailFor, notifyGoing, notifySpotOpened, sendEventEmailsAfter } from "./event-news";
import { eventEmailSelect, eventLifecycleFields, rsvpItemInclude } from "./fields";
import {
	clearRsvpCookie,
	getAnonymousRsvp,
	eventLinkCookieExpires,
	setRsvpCookie,
} from "./rsvp-access";
import { assignGoingStatus, choosePromotions, partySize } from "@/lib/utils/waitlist";
import { ATTENDEE_STATUSES } from "@/lib/const/rsvp";


const CONFIRM_LIMIT = { maxRequests: 5, windowMs: 24 * 60 * 60 * 1000 };

function normalizeGuests(
	status: RsvpCreateInput["status"],
	guests: RsvpCreateInput["guests"],
): { name: string | null }[] {
	if (status !== "GOING") return [];
	if (!guests?.length) return [];
	const guest = guests[0];
	const trimmed = guest.name?.trim();
	return [{ name: trimmed && trimmed.length > 0 ? trimmed : null }];
}

/**
 * Serialize RSVP writes (and later: promotion, capacity, cancel, delete) for one event.
 * Reentrant inside the transaction that already holds it.
 */
export async function lockEventRsvps(eventId: string, tx: Prisma.TransactionClient) {
	await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('event-rsvps'), hashtext(${eventId}))`;
}

export type PromotedRsvp = { id: string; userId: string | null; name: string; email: string };

async function goingHeadcount(tx: Prisma.TransactionClient, eventId: string, exceptId?: string): Promise<number> {
	const going = await tx.rsvp.findMany({
		where: { eventId, status: "GOING", ...(exceptId ? { id: { not: exceptId } } : {}) },
		select: { _count: { select: { guests: true } } },
	});
	return going.reduce((n, row) => n + partySize(row._count.guests), 0);
}

/** First waitlisted parties that fit, in statusChangedAt order. Skip ones that don't fit. */
export async function promoteWaitlist(tx: Prisma.TransactionClient, eventId: string): Promise<PromotedRsvp[]> {
	const event = await tx.event.findUnique({
		where: { id: eventId },
		select: { capacity: true, ...eventLifecycleFields },
	});
	if (!event || eventOpenState(event) !== "open") return [];
	const waiting = await tx.rsvp.findMany({
		where: { eventId, status: "WAITLIST" },
		orderBy: { statusChangedAt: "asc" },
		select: { id: true, userId: true, name: true, email: true, _count: { select: { guests: true } } },
	});
	const head = await goingHeadcount(tx, eventId);
	const picked = choosePromotions(
		waiting.map((row) => ({ ...row, party: partySize(row._count.guests) })),
		event.capacity,
		head,
	);
	const promoted: PromotedRsvp[] = [];
	for (const row of picked) {
		await tx.rsvp.update({
			where: { id: row.id },
			data: { status: "GOING", statusChangedAt: new Date() },
		});
		promoted.push({ id: row.id, userId: row.userId, name: row.name, email: row.email });
	}
	return promoted;
}

type RsvpGateRow = {
	status: string;
	cancelledAt: Date | null;
	eventDateTime: Date;
	eventEndDateTime: Date | null;
};

const RSVP_REFUSAL: Record<Exclude<EventOpenState, "open">, string> = {
	unpublished: "RSVPs are only accepted for published events",
	cancelled: "This event was cancelled",
	ended: "This event has ended",
};

/** Refuse RSVP changes on an event that is unpublished, cancelled, or over. */
function assertAcceptingRsvps<T extends RsvpGateRow>(event: T | null): asserts event is T {
	const state = event ? eventOpenState(event) : "unpublished";
	if (state !== "open") throw new DomainError(RSVP_REFUSAL[state]);
}

/**
 * Create or update an RSVP for an event (one RSVP per email per event).
 *
 * Runs under `lockEventRsvps` and re-reads the existing row inside the transaction. A recognized
 * anonymous visitor updates their own row; otherwise the newest answer for that email replaces
 * the earlier one. Returns `statusChanged` so confirmations fire on create or a status change,
 * not on a plus-one-only edit.
 */
export async function createOrUpdateRsvp(
	eventId: string,
	data: RsvpCreateInput,
	options?: { userId?: string | null; recognizedRsvpId?: string | null },
): Promise<{ rsvp: RsvpItem; created: boolean; statusChanged: boolean; promoted: PromotedRsvp[] }> {
	const email = data.email.trim().toLowerCase();
	const requestedUserId = options?.userId;
	// Clients never send WAITLIST; treat it as a Going request.
	const requested = data.status === "WAITLIST" ? "GOING" : data.status;

	return prisma.$transaction(async (tx) => {
		await lockEventRsvps(eventId, tx);

		let existing = options?.recognizedRsvpId
			? await tx.rsvp.findFirst({ where: { id: options.recognizedRsvpId, eventId, userId: null } })
			: null;
		if (!existing) {
			existing = await tx.rsvp.findUnique({ where: { eventId_email: { eventId, email } } });
		}

		if (!requestedUserId && existing?.userId) {
			throw new DomainError("This RSVP belongs to a member account. Sign in to change it.", "forbidden");
		}

		const eventRow = await tx.event.findUnique({
			where: { id: eventId },
			select: { capacity: true, ...eventLifecycleFields },
		});
		assertAcceptingRsvps(eventRow);
		const capacity = eventRow.capacity ?? null;

		let resolved: RsvpStatus = requested;
		if (requested === "GOING") {
			const assigned = assignGoingStatus({
				existingStatus: existing?.status,
				capacity,
				headExcludingSelf: await goingHeadcount(tx, eventId, existing?.id),
				party: partySize(normalizeGuests("GOING", data.guests).length),
			});
			if ("error" in assigned) throw new DomainError(assigned.error);
			resolved = assigned.status;
		}

		const userId = requestedUserId ?? existing?.userId ?? null;
		const rowEmail = existing?.email ?? email;
		const statusChanged = !existing || existing.status !== resolved;

		const row = existing
			? await tx.rsvp.update({
				where: { id: existing.id },
				data: {
					name: data.name.trim(),
					status: resolved,
					userId,
					...(statusChanged ? { statusChangedAt: new Date() } : {}),
				},
			})
			: await tx.rsvp.create({
				data: {
					eventId,
					name: data.name.trim(),
					email: rowEmail,
					status: resolved,
					userId,
				},
			});

		await tx.rsvpGuest.deleteMany({ where: { rsvpId: row.id } });
		const keepGuests = resolved === "GOING" || resolved === "WAITLIST";
		const normalized = keepGuests ? normalizeGuests("GOING", data.guests) : [];
		if (normalized.length > 0) {
			await tx.rsvpGuest.createMany({
				data: normalized.map((g) => ({ rsvpId: row.id, name: g.name })),
			});
		}

		const promoted = await promoteWaitlist(tx, eventId);

		const withGuests = await tx.rsvp.findUniqueOrThrow({
			where: { id: row.id },
			include: rsvpItemInclude,
		});

		return {
			rsvp: withGuests as RsvpItem,
			created: !existing,
			statusChanged,
			promoted,
		};
	});
}

/**
 * The RSVP form's starting point for this viewer, on a published event (drafts take no RSVPs).
 * A member's RSVP is found by their account email, the key `createOrUpdateRsvp` writes. A guest
 * is recognized only by this browser's RSVP cookie.
 */
export async function getViewerRsvp(event: { id: string; status: string }, userId: string | null): Promise<ViewerRsvp | null> {
	if (event.status !== "PUBLISHED") return null;
	if (userId) {
		const user = await getUserById(userId);
		if (!user) return null;
		const rsvp = await prisma.rsvp.findUnique({
			where: { eventId_email: { eventId: event.id, email: normalizeEmail(user.email) } },
			include: rsvpItemInclude,
		}) as RsvpItem | null;
		return {
			...(await rsvpPrefill(event.id, rsvp)),
			name: getUserDisplayName(user),
			email: user.email,
			member: {
				id: user.id,
				handle: user.handle,
				displayName: user.displayName,
				avatarImageId: user.avatarImageId,
				avatarImage: user.avatarImage,
			},
			recognizedName: null,
		};
	}
	const anon = await getAnonymousRsvp(event.id);
	if (!anon) return null;
	return { ...(await rsvpPrefill(event.id, anon)), name: anon.name, email: anon.email, member: null, recognizedName: anon.name };
}

async function rsvpPrefill(eventId: string, rsvp: RsvpItem | null) {
	return {
		status: rsvp?.status ?? null,
		hasPlusOne: (rsvp?.guests.length ?? 0) > 0,
		guestName: rsvp?.guests[0]?.name ?? null,
		waitlistPosition: rsvp ? await getWaitlistPosition(eventId, rsvp) : null,
	};
}

/**
 * Get all RSVPs for an event, ordered by most recent first.
 */
export async function getRsvpsByEvent(eventId: string): Promise<RsvpItem[]> {
	return prisma.rsvp.findMany({
		where: { eventId },
		orderBy: { createdAt: "desc" },
		include: rsvpItemInclude,
	}) as Promise<RsvpItem[]>;
}

/**
 * Get aggregate RSVP counts for an event.
 * goingTotal = GOING host RSVPs + their plus-ones; MAYBE is shown but never counted toward capacity.
 */
export async function getRsvpCounts(eventId: string): Promise<RsvpCountSummary> {
	const [counts, guestCount, event] = await Promise.all([
		prisma.rsvp.groupBy({
			by: ["status"],
			where: { eventId },
			_count: { status: true },
		}),
		prisma.rsvpGuest.count({
			where: { rsvp: { eventId, status: "GOING" } },
		}),
		prisma.event.findUnique({ where: { id: eventId }, select: { capacity: true } }),
	]);

	const summary: RsvpCountSummary = {
		going: 0,
		maybe: 0,
		cantMakeIt: 0,
		waitlist: 0,
		attendees: 0,
		total: 0,
		guests: guestCount,
		goingTotal: 0,
		capacity: event?.capacity ?? null,
		spotsLeft: null,
	};

	for (const row of counts) {
		const count = row._count.status;
		switch (row.status) {
			case "GOING":
				summary.going = count;
				break;
			case "MAYBE":
				summary.maybe = count;
				break;
			case "CANT_MAKE_IT":
				summary.cantMakeIt = count;
				break;
			case "WAITLIST":
				summary.waitlist = count;
				break;
		}
		summary.total += count;
		if ((ATTENDEE_STATUSES as readonly string[]).includes(row.status)) summary.attendees += count;
	}

	summary.goingTotal = summary.going + summary.guests;
	if (summary.capacity != null) {
		summary.spotsLeft = Math.max(0, summary.capacity - summary.goingTotal);
	}

	return summary;
}

/** Place in line for a waitlisted RSVP (1-based), or null when they aren't waiting. */
export async function getWaitlistPosition(
	eventId: string,
	rsvp: { status: RsvpStatus; statusChangedAt: Date } | null | undefined,
): Promise<number | null> {
	if (!rsvp || rsvp.status !== "WAITLIST") return null;
	return prisma.rsvp.count({
		where: {
			eventId,
			status: "WAITLIST",
			statusChangedAt: { lte: rsvp.statusChangedAt },
		},
	});
}

/**
 * Email the RSVP's confirmation, at most CONFIRM_LIMIT a day per address (§5.8). Keyed by the
 * address, not the RSVP or the IP: one address can't be flooded by RSVPing across events, and a
 * crowd on one venue's wifi isn't blocked. Over the limit only the email is skipped; the RSVP saved.
 */
function queueRsvpConfirmation(rsvp: RsvpItem, eventId: string): void {
	if (!checkRateLimit(`rsvp-confirm:${normalizeEmail(rsvp.email)}`, CONFIRM_LIMIT).allowed) return;
	sendEventEmailsAfter(async () => {
		const event = await prisma.event.findUnique({ where: { id: eventId }, select: eventEmailSelect });
		if (!event) return [];
		const waitlistPosition = (await getWaitlistPosition(eventId, rsvp)) ?? undefined;
		return [eventEmailFor("confirmation", event, rsvp, { waitlistPosition })];
	}, { key: "event.rsvp_email_failed", meta: { eventId, rsvpId: rsvp.id } });
}

/**
 * Submit an RSVP for a published event the viewer can see (members and anonymous guests alike).
 * A member's name/email come from their account, never the client, and record `userId`; an
 * anonymous submission can't touch an RSVP that belongs to a member account. A recognized
 * anonymous visitor changes their own RSVP. Refusals throw DomainError. Hosts are told when
 * the RSVP becomes Going. Confirmations go to the RSVP's address on create or status change.
 */
export async function submitRsvp(
	ctx: SessionContext | null,
	eventId: string,
	input: { status: RsvpStatus; name?: string; email?: string; guests?: RsvpCreateInput["guests"] },
): Promise<RsvpItem> {
	const userId = ctx?.userId ?? null;
	// A viewer who can't see the event (missing / PRIVATE / another owner's draft) gets not_found BEFORE
	// the published-state check, so a non-owner can't tell an unpublished draft from a missing event.
	// A signed-out guest is the request's viewer, so their RSVP cookie keeps a narrowed event (rule 10).
	const viewer = userId ? await viewerFor(userId, ctx?.activePageId ?? null) : await getViewerContext();
	const event = await requireViewableEvent(eventId, viewer);
	if (!event) throw new DomainError("Event not found", "not_found");
	assertAcceptingRsvps(event);

	let data: RsvpCreateInput;
	if (userId) {
		const user = await getUserById(userId);
		if (!user) throw new DomainError("Please log in to continue.", "unauthorized");
		data = { name: getUserDisplayName(user), email: user.email, status: input.status, guests: input.guests };
	} else {
		data = { name: input.name as string, email: input.email as string, status: input.status, guests: input.guests };
	}

	const validation = validateRsvpData(data);
	if (!validation.valid) throw new DomainError(validation.error || "Invalid RSVP data");

	const recognized = userId ? null : await getAnonymousRsvp(eventId);

	const { rsvp, created, statusChanged, promoted } = await createOrUpdateRsvp(eventId, data, {
		userId,
		recognizedRsvpId: recognized?.id,
	});

	if (!userId) {
		await setRsvpCookie(eventId, rsvp.id, eventLinkCookieExpires(event.eventDateTime, event.eventEndDateTime));
	}

	// A guest this browser didn't know (a fresh browser, or after "Not you?") gets a confirmation
	// even for the same answer: it's how they get their manage link back.
	if (created || statusChanged || (!userId && !recognized)) {
		queueRsvpConfirmation(rsvp, eventId);
	}

	if (rsvp.status === "GOING" && (created || statusChanged)) {
		await notifyGoing(eventId, { userId: rsvp.userId, name: data.name.trim() });
	}

	await notifySpotOpened({ id: eventId, userId: event.userId, asPageId: event.asPageId }, promoted.filter((p) => p.id !== rsvp.id));

	return rsvp;
}

/**
 * A recognized guest takes their RSVP back: the row (and its +1) goes, the waitlist moves up,
 * and the cookie is cleared. Members say Can't make it instead (`submitRsvp`).
 */
export async function removeAnonymousRsvp(eventId: string): Promise<void> {
	const viewer = await getViewerContext();
	const event = await requireViewableEvent(eventId, viewer);
	if (!event) throw new DomainError("Event not found", "not_found");
	const recognized = await getAnonymousRsvp(eventId);
	if (!recognized) throw new DomainError("We couldn't find your RSVP", "not_found");

	const promoted = await prisma.$transaction(async (tx) => {
		await lockEventRsvps(eventId, tx);
		const row = await tx.event.findUnique({
			where: { id: eventId },
			select: eventLifecycleFields,
		});
		assertAcceptingRsvps(row);
		await tx.rsvp.deleteMany({ where: { id: recognized.id, eventId, userId: null } });
		return promoteWaitlist(tx, eventId);
	});

	await clearRsvpCookie(eventId);
	await notifySpotOpened({ id: eventId, userId: event.userId, asPageId: event.asPageId }, promoted);
}

/** Drop the anonymous recognition cookie so this browser can RSVP as someone else. */
export async function forgetAnonymousRsvp(eventId: string): Promise<void> {
	await clearRsvpCookie(eventId);
}

/** After capacity goes up or away: promote whoever now fits, then notify. */
export async function promoteAfterCapacityChange(eventId: string): Promise<void> {
	const event = await prisma.event.findUnique({
		where: { id: eventId },
		select: { userId: true, asPageId: true },
	});
	if (!event) return;
	const promoted = await prisma.$transaction(async (tx) => {
		await lockEventRsvps(eventId, tx);
		return promoteWaitlist(tx, eventId);
	});
	await notifySpotOpened({ id: eventId, ...event }, promoted);
}
