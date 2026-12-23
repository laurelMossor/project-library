// ⚠️ SERVER-ONLY: This file uses prisma (database client)
// Do not import this in client components! Only use in API routes, server components, or "use server" functions.

import { after } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { getUserById, publicUserEmbedFields } from "./user";
import { DomainError } from "./domain-error";
import type { SessionContext } from "./session";
import { requireViewableEvent, viewerFor } from "./visibility";
import { emitActivity, type ActorRef } from "./activity";
import { speakerRef } from "./content-placement";
import { validateRsvpData } from "@/lib/validations";
import { getUserDisplayName } from "@/lib/types/user";
import { NotificationObject } from "@prisma/client";
import type { RsvpItem, RsvpCreateInput, RsvpCountSummary, RsvpStatus } from "@/lib/types/rsvp";
import { hasEnded, formatEventWhen } from "@/lib/utils/event-time";
import { googleCalendarUrl } from "@/lib/utils/event-calendar";
import { DEFAULT_EVENT_TIMEZONE } from "@/lib/utils/datetime";
import { checkRateLimit } from "./rate-limit";
import { sendEventEmails } from "./email/emails";
import { logAction } from "./log";
import { absoluteUrl } from "./url";
import { API_EVENT_CALENDAR_WITH_TOKEN, EVENT_DETAIL } from "@/lib/const/routes";
import { signCalendarToken } from "./signed-token";
import {
	clearRsvpCookie,
	getAnonymousRsvp,
	rsvpCookieExpires,
	rsvpManageLink,
	setRsvpCookie,
} from "./rsvp-access";
import type { EventEmailProps, EventEmailStatus } from "./email/templates/EventEmail";
import { assignGoingStatus, choosePromotions, partySize } from "@/lib/utils/waitlist";

const rsvpWithGuestsSelect = {
	include: {
		guests: true,
		user: { select: publicUserEmbedFields },
	},
} as const;

const CONFIRM_LIMIT = { maxRequests: 10, windowMs: 24 * 60 * 60 * 1000 };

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
		select: { capacity: true, cancelledAt: true, eventDateTime: true, eventEndDateTime: true },
	});
	if (!event || event.cancelledAt || hasEnded(event.eventDateTime, event.eventEndDateTime)) return [];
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
			select: { capacity: true, cancelledAt: true, eventDateTime: true, eventEndDateTime: true, status: true },
		});
		if (!eventRow || eventRow.status !== "PUBLISHED") throw new DomainError("RSVPs are only accepted for published events");
		if (eventRow.cancelledAt) throw new DomainError("This event was cancelled");
		if (hasEnded(eventRow.eventDateTime, eventRow.eventEndDateTime)) throw new DomainError("This event has ended");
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
			include: { guests: true, user: { select: publicUserEmbedFields } },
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
 * Get a single RSVP by eventId + email, or null if none exists.
 */
export async function getRsvpByEmail(eventId: string, email: string): Promise<RsvpItem | null> {
	return prisma.rsvp.findUnique({
		where: {
			eventId_email: {
				eventId,
				email: email.trim().toLowerCase(),
			},
		},
		...rsvpWithGuestsSelect,
	}) as Promise<RsvpItem | null>;
}

/**
 * Get all RSVPs for an event, ordered by most recent first.
 */
export async function getRsvpsByEvent(eventId: string): Promise<RsvpItem[]> {
	return prisma.rsvp.findMany({
		where: { eventId },
		orderBy: { createdAt: "desc" },
		...rsvpWithGuestsSelect,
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
	rsvp: { status: RsvpStatus; statusChangedAt?: Date | null; createdAt: Date } | null | undefined,
): Promise<number | null> {
	if (!rsvp || rsvp.status !== "WAITLIST") return null;
	return prisma.rsvp.count({
		where: {
			eventId,
			status: "WAITLIST",
			statusChangedAt: { lte: rsvp.statusChangedAt ?? rsvp.createdAt },
		},
	});
}

const confirmationEventSelect = {
	id: true,
	title: true,
	eventDateTime: true,
	eventEndDateTime: true,
	eventTimezone: true,
	location: true,
} as const;

function confirmationEmail(
	rsvp: RsvpItem,
	event: {
		id: string;
		title: string | null;
		eventDateTime: Date;
		eventEndDateTime: Date | null;
		eventTimezone: string | null;
		location: string;
	},
	waitlistPosition?: number,
): EventEmailProps & { to: string } {
	const title = event.title?.trim() || "the event";
	const tz = event.eventTimezone || DEFAULT_EVENT_TIMEZONE;
	const eventUrl = absoluteUrl(EVENT_DETAIL(event.id));
	const calendar = rsvp.status !== "CANT_MAKE_IT" && rsvp.status !== "WAITLIST";
	const calendarToken = calendar ? signCalendarToken(event.id) : null;
	return {
		to: rsvp.email,
		kind: "confirmation",
		status: rsvp.status as EventEmailStatus,
		eventTitle: title,
		when: formatEventWhen(event.eventDateTime, event.eventEndDateTime, tz),
		location: event.location,
		eventUrl,
		waitlistPosition,
		googleUrl: calendar
			? googleCalendarUrl({
				title,
				location: event.location,
				start: event.eventDateTime,
				end: event.eventEndDateTime,
				url: eventUrl,
			})
			: null,
		icsUrl: calendarToken ? absoluteUrl(API_EVENT_CALENDAR_WITH_TOKEN(event.id, calendarToken)) : null,
		manageUrl: rsvp.userId ? null : absoluteUrl(rsvpManageLink(event.id, rsvp.id)),
		isMember: !!rsvp.userId,
	};
}

function queueRsvpConfirmation(rsvp: RsvpItem, eventId: string): void {
	if (!checkRateLimit(`rsvp-confirm:${rsvp.id}`, CONFIRM_LIMIT).allowed) return;
	after(async () => {
		const event = await prisma.event.findUnique({
			where: { id: eventId },
			select: confirmationEventSelect,
		});
		if (!event) return;
		let waitlistPosition: number | undefined;
		if (rsvp.status === "WAITLIST") {
			waitlistPosition = await prisma.rsvp.count({
				where: {
					eventId,
					status: "WAITLIST",
					statusChangedAt: { lte: rsvp.statusChangedAt ?? rsvp.createdAt },
				},
			});
		}
		const sent = await sendEventEmails([confirmationEmail(rsvp, event, waitlistPosition)]);
		if (!sent.ok) {
			logAction("event.rsvp_email_failed", undefined, {
				eventId,
				rsvpId: rsvp.id,
				error: sent.error,
			});
		}
	});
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
	const viewer = await viewerFor(userId, ctx?.activePageId ?? null);
	const event = await requireViewableEvent(eventId, viewer);
	if (!event) throw new DomainError("Event not found", "not_found");
	if (event.status !== "PUBLISHED") throw new DomainError("RSVPs are only accepted for published events");
	if (event.cancelledAt) throw new DomainError("This event was cancelled");
	if (hasEnded(event.eventDateTime, event.eventEndDateTime)) {
		throw new DomainError("This event has ended");
	}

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
		await setRsvpCookie(eventId, rsvp.id, rsvpCookieExpires(event.eventDateTime, event.eventEndDateTime));
	}

	if (created || statusChanged) {
		queueRsvpConfirmation(rsvp, eventId);
	}

	if (rsvp.status === "GOING" && (created || statusChanged)) {
		const actor: ActorRef = rsvp.userId
			? { type: "USER", id: rsvp.userId }
			: { type: "ANON", label: data.name.trim() };
		await emitActivity("rsvp.going", actor, { type: "EVENT", id: eventId }, { type: NotificationObject.EVENT, id: eventId });
	}

	await notifyPromoted(eventId, event.userId, event.asPageId, promoted.filter((p) => p.id !== rsvp.id));

	return rsvp;
}

async function notifyPromoted(
	eventId: string,
	hostUserId: string,
	asPageId: string | null,
	promoted: PromotedRsvp[],
): Promise<void> {
	for (const row of promoted) {
		const actor: ActorRef = row.userId
			? { type: "USER", id: row.userId }
			: { type: "ANON", label: row.name };
		if (row.userId) {
			await emitActivity(
				"rsvp.spot_opened",
				speakerRef(hostUserId, asPageId),
				{ type: "USER", id: row.userId },
				{ type: NotificationObject.EVENT, id: eventId },
			);
		} else {
			after(async () => {
				const event = await prisma.event.findUnique({ where: { id: eventId }, select: confirmationEventSelect });
				if (!event) return;
				const sent = await sendEventEmails([{
					...confirmationEmail({ ...row, eventId, status: "GOING", guests: [], createdAt: new Date(), updatedAt: new Date() }, event),
					kind: "spot_opened",
					status: "GOING",
				}]);
				if (!sent.ok) logAction("event.spot_opened_email_failed", undefined, { eventId, rsvpId: row.id, error: sent.error });
			});
		}
		await emitActivity("rsvp.going", actor, { type: "EVENT", id: eventId }, { type: NotificationObject.EVENT, id: eventId });
	}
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
	await notifyPromoted(eventId, event.userId, event.asPageId, promoted);
}
