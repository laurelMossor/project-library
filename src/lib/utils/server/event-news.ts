// ⚠️ SERVER-ONLY: tell event attendees that something happened — members via the dispatcher,
// anonymous RSVPs via after() email, the same split notifyPageActivity uses for pages.

import { after } from "next/server";
import { NotificationObject, type Prisma, type RsvpStatus } from "@prisma/client";
import { emitActivity, type ActorRef } from "./activity";
import { canPostAsPage } from "./permission";
import { prisma } from "./prisma";
import { sendEventEmails } from "./email/emails";
import { logAction } from "./log";
import { absoluteUrl } from "./url";
import { API_EVENT_CALENDAR_WITH_TOKEN, EVENT_DETAIL } from "@/lib/const/routes";
import { signCalendarToken } from "./signed-token";
import { rsvpManageLink } from "./rsvp-access";
import { formatEventWhen, hasEnded, REMINDER_WINDOW_MS } from "@/lib/utils/event-time";
import { eventEmailSelect } from "./fields";
import { googleCalendarUrl } from "@/lib/utils/event-calendar";
import { DEFAULT_EVENT_TIMEZONE } from "@/lib/utils/datetime";
import { AUDIENCE_RSVP_STATUSES, type EventAudience } from "@/lib/const/rsvp";
import type { EventEmailKind, EventEmailProps } from "./email/templates/EventEmail";

const DELETED_EMAIL_SUFFIX = "@deleted.invalid";

/**
 * Who an event notice names (VISIBILITY_RULES §5.3). Callers pass only the person who acted, never
 * an actor: the profile switcher's page is not a voice outside `speakingAction` (§2).
 * - "event": the event's page, when it's posted as a page and they may speak for it; else them.
 * - "author": always them. An update speaks as its author (§5.5).
 * - "none": no one acted (the reminder).
 */
type EventVoice = "event" | "author" | "none";

// Every attendee hears its event's news, whatever the event's tier: an RSVP keeps the event
// (VISIBILITY_RULES rule 10). Members are still gated through NOTIFICATION_POLICY.
const NEWS: Record<string, { kind: EventEmailKind; audience: EventAudience; voice: EventVoice }> = {
	"event.update": { kind: "update", audience: "ATTENDEES", voice: "author" },
	"event.changed": { kind: "changed", audience: "ATTENDEES", voice: "event" },
	"event.cancelled": { kind: "cancelled", audience: "ATTENDEES", voice: "event" },
	"event.reminder": { kind: "reminder", audience: "GOING", voice: "none" },
};

/** Event notices sent to one person each, and the voice they name. */
const PERSON_NEWS = { "event.host_added": "event", "event.invited": "event" } as const satisfies Record<string, EventVoice>;

const REMINDER_ACTOR: ActorRef = { type: "ANON", label: "Reminder" };

/** The one rule for who an event notice names. */
async function eventActor(asPageId: string | null, userId: string | null, voice: EventVoice): Promise<ActorRef> {
	if (voice === "none" || !userId) return REMINDER_ACTOR;
	if (voice === "event" && asPageId && await canPostAsPage(userId, asPageId)) return { type: "PAGE", id: asPageId };
	return { type: "USER", id: userId };
}

type EmailEvent = Prisma.EventGetPayload<{ select: typeof eventEmailSelect }>;
type EmailRsvp = { id: string; email: string; userId: string | null; status?: RsvpStatus; name?: string | null };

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
		...(rsvp.status ? { status: rsvp.status } : {}),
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
 * moment. `actorUserId` is the person who acted (null: no one did); the notice names them or the
 * event's page by `NEWS`, and never tells them. Never throws. Skips @deleted.invalid addresses.
 * Guests hear every kind whatever the event's tier, because an RSVP keeps the event (rule 10).
 */
export async function notifyEventAttendees(
	action: keyof typeof NEWS,
	eventId: string,
	actorUserId: string | null,
	extra?: { body?: string },
): Promise<void> {
	const news = NEWS[action];
	if (!news) return;
	try {
		const event = await prisma.event.findUnique({ where: { id: eventId }, select: { ...eventEmailSelect, asPageId: true } });
		if (!event) return;
		const actor = await eventActor(event.asPageId, actorUserId, news.voice);
		await emitActivity(
			action,
			actor,
			{ type: "EVENT", id: eventId },
			{ type: NotificationObject.EVENT, id: eventId },
			actorUserId ? { authorUserId: actorUserId } : undefined,
		);

		if (news.audience === "HOSTS") return;
		const anonymous = await prisma.rsvp.findMany({
			where: { ...attendeeRsvpWhere(eventId, news.audience), userId: null },
			select: { id: true, email: true, userId: true, status: true },
		});
		if (anonymous.length === 0) return;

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

/**
 * Tell people one by one about an event: you were made a host, you were invited. Each send names
 * the person who acted, or the event's page by the same rule as `notifyEventAttendees`. Reads the
 * event once and works out each distinct actor once. Never throws.
 */
export async function notifyEventPeople(
	action: keyof typeof PERSON_NEWS,
	eventId: string,
	sends: { actorUserId: string; recipientUserId: string }[],
): Promise<void> {
	if (sends.length === 0) return;
	try {
		const event = await prisma.event.findUnique({ where: { id: eventId }, select: { asPageId: true } });
		if (!event) return;
		const actors = new Map<string, ActorRef>();
		for (const { actorUserId } of sends) {
			if (!actors.has(actorUserId)) actors.set(actorUserId, await eventActor(event.asPageId, actorUserId, PERSON_NEWS[action]));
		}
		for (const { actorUserId, recipientUserId } of sends) {
			await emitActivity(
				action,
				actors.get(actorUserId)!,
				{ type: "USER", id: recipientUserId },
				{ type: NotificationObject.EVENT, id: eventId },
				{ authorUserId: actorUserId },
			);
		}
	} catch (err) {
		logAction("event.news_failed", undefined, { eventId, action, error: String(err) });
	}
}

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
			await notifyEventAttendees("event.reminder", event.id, null);
		} catch (err) {
			logAction("event.reminder_failed", undefined, { eventId: event.id, error: String(err) });
		}
	}
	return { claimed };
}
