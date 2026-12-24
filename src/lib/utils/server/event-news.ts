// ⚠️ SERVER-ONLY: tell event attendees that something happened — members via the dispatcher,
// anonymous RSVPs via after() email, the same split notifyPageActivity uses for pages.

import { after } from "next/server";
import { NotificationObject, type Prisma } from "@prisma/client";
import { emitActivity, type ActorRef, type ActivityOptions } from "./activity";
import { prisma } from "./prisma";
import { sendEventEmails } from "./email/emails";
import { logAction } from "./log";
import { absoluteUrl } from "./url";
import { API_EVENT_CALENDAR_WITH_TOKEN, EVENT_DETAIL } from "@/lib/const/routes";
import { signCalendarToken } from "./signed-token";
import { rsvpManageLink } from "./rsvp-access";
import { formatEventWhen, hasEnded } from "@/lib/utils/event-time";
import { googleCalendarUrl } from "@/lib/utils/event-calendar";
import { DEFAULT_EVENT_TIMEZONE } from "@/lib/utils/datetime";
import { AUDIENCE_RSVP_STATUSES, type EventAudience } from "@/lib/const/rsvp";
import type { EventEmailKind, EventEmailProps, EventEmailStatus } from "./email/templates/EventEmail";

const DELETED_EMAIL_SUFFIX = "@deleted.invalid";

// Every attendee hears its event's news, whatever the event's tier: an RSVP keeps the event
// (VISIBILITY_RULES rule 10). Members are still gated through NOTIFICATION_POLICY.
const NEWS: Record<string, { kind: EventEmailKind; audience: EventAudience }> = {
	"event.update": { kind: "update", audience: "ATTENDEES" },
	"event.changed": { kind: "changed", audience: "ATTENDEES" },
	"event.cancelled": { kind: "cancelled", audience: "ATTENDEES" },
	"event.reminder": { kind: "reminder", audience: "GOING" },
};

/** What `eventEmailFor` reads off an event. */
export const eventEmailSelect = {
	id: true,
	title: true,
	eventDateTime: true,
	eventEndDateTime: true,
	eventTimezone: true,
	location: true,
	cancelledAt: true,
} as const;

type EmailEvent = Prisma.EventGetPayload<{ select: typeof eventEmailSelect }>;
type EmailRsvp = { id: string; email: string; userId: string | null; status?: string; name?: string | null };

/**
 * One event email to one RSVP. Owns the rules every event email follows:
 * - a guest's event link is their signed manage link, so it recognizes them on the event page;
 * - calendar links only while the event is open and they're Going or Maybe;
 * - the Change your RSVP line (or the member's note) only while the event is open;
 * - "Hi {name}," on confirmations and spot-opened emails.
 */
export function eventEmailFor(
	kind: EventEmailKind,
	event: EmailEvent,
	rsvp: EmailRsvp,
	extra?: { body?: string; waitlistPosition?: number },
): EventEmailProps & { to: string } {
	const title = event.title?.trim() || "the event";
	const tz = event.eventTimezone || DEFAULT_EVENT_TIMEZONE;
	const signed = rsvp.userId ? null : absoluteUrl(rsvpManageLink(event.id, rsvp.id));
	const eventUrl = signed ?? absoluteUrl(EVENT_DETAIL(event.id));
	const open = !event.cancelledAt && !hasEnded(event.eventDateTime, event.eventEndDateTime);
	const calendar = open && rsvp.status !== "CANT_MAKE_IT" && rsvp.status !== "WAITLIST";
	const calendarToken = calendar ? signCalendarToken(event.id) : null;
	const named = kind === "confirmation" || kind === "spot_opened";
	return {
		to: rsvp.email,
		kind,
		...(rsvp.status ? { status: rsvp.status as EventEmailStatus } : {}),
		eventTitle: title,
		when: formatEventWhen(event.eventDateTime, event.eventEndDateTime, tz),
		location: event.location,
		eventUrl,
		name: named ? rsvp.name ?? null : null,
		body: extra?.body ?? null,
		waitlistPosition: extra?.waitlistPosition,
		googleUrl: calendar
			? googleCalendarUrl({
				title,
				location: event.location,
				start: event.eventDateTime,
				end: event.eventEndDateTime,
				url: absoluteUrl(EVENT_DETAIL(event.id)),
			})
			: null,
		icsUrl: calendarToken ? absoluteUrl(API_EVENT_CALENDAR_WITH_TOKEN(event.id, calendarToken)) : null,
		manageUrl: open ? signed : null,
		isMember: open && !!rsvp.userId,
	};
}

/** RSVPs an audience reaches: its statuses, minus deleted accounts' scrubbed addresses. */
function attendeeRsvpWhere(eventId: string, audience: Exclude<EventAudience, "HOSTS">): Prisma.RsvpWhereInput {
	return {
		eventId,
		status: { in: [...AUDIENCE_RSVP_STATUSES[audience]] },
		NOT: { email: { endsWith: DELETED_EMAIL_SUFFIX } },
	};
}

/**
 * How many people a cancellation tells: every attendee but the person cancelling.
 * The OR keeps guest rows, which a bare `userId != x` drops in SQL (NULL never compares).
 */
export function countCancellationAudience(eventId: string, cancellerUserId: string): Promise<number> {
	return prisma.rsvp.count({
		where: {
			...attendeeRsvpWhere(eventId, "ATTENDEES"),
			OR: [{ userId: null }, { userId: { not: cancellerUserId } }],
		},
	});
}

/**
 * Notify members (bell + digest) and anonymous attendees (one-shot email) about an event
 * moment. Never throws. Skips @deleted.invalid addresses. Guests hear every kind whatever the
 * event's tier, because an RSVP keeps the event (rule 10).
 */
export async function notifyEventAttendees(
	action: string,
	eventId: string,
	actor: ActorRef,
	extra?: ActivityOptions & { body?: string },
): Promise<void> {
	const news = NEWS[action];
	if (!news) return;
	try {
		await emitActivity(action, actor, { type: "EVENT", id: eventId }, { type: NotificationObject.EVENT, id: eventId }, extra);

		if (news.audience === "HOSTS") return;
		const anonymous = await prisma.rsvp.findMany({
			where: { ...attendeeRsvpWhere(eventId, news.audience), userId: null },
			select: { id: true, email: true, userId: true, status: true },
		});
		if (anonymous.length === 0) return;

		const event = await prisma.event.findUnique({ where: { id: eventId }, select: eventEmailSelect });
		if (!event) return;
		const body = extra?.body;
		after(async () => {
			const sent = await sendEventEmails(anonymous.map((rsvp) => eventEmailFor(news.kind, event, rsvp, { body })));
			if (!sent.ok) {
				logAction("event.news_email_failed", undefined, { eventId, action, error: sent.error });
			}
		});
	} catch (err) {
		logAction("event.news_failed", undefined, { eventId, action, error: String(err) });
	}
}

const REMINDER_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Claim published, uncancelled events whose start is within the next 24 hours and
 * that have not been reminded yet, then notify everyone Going. A lost claim
 * (another worker already set reminderSentAt) skips notify. Never throws per event.
 */
export async function sendDueEventReminders(now = new Date()): Promise<{ claimed: number }> {
	const until = new Date(now.getTime() + REMINDER_WINDOW_MS);
	const due = await prisma.event.findMany({
		where: {
			status: "PUBLISHED",
			cancelledAt: null,
			reminderSentAt: null,
			eventDateTime: { gt: now, lte: until },
		},
		select: { id: true },
	});
	let claimed = 0;
	for (const event of due) {
		try {
			const result = await prisma.event.updateMany({
				where: { id: event.id, reminderSentAt: null },
				data: { reminderSentAt: now },
			});
			if (result.count !== 1) continue;
			claimed++;
			await notifyEventAttendees("event.reminder", event.id, { type: "ANON", label: "Reminder" });
		} catch (err) {
			logAction("event.reminder_failed", undefined, { eventId: event.id, error: String(err) });
		}
	}
	return { claimed };
}
