// ⚠️ SERVER-ONLY: tell event attendees that something happened — members via the dispatcher,
// anonymous RSVPs via after() email, the same split notifyPageActivity uses for pages.

import { after } from "next/server";
import { NotificationObject } from "@prisma/client";
import { emitActivity, type ActorRef, type ActivityOptions } from "./activity";
import { prisma } from "./prisma";
import { requireViewableEvent, UNAUTHED_VIEWER } from "./visibility";
import { sendEventEmails } from "./email/emails";
import { logAction } from "./log";
import { absoluteUrl } from "./url";
import { API_EVENT_CALENDAR_WITH_TOKEN, EVENT_DETAIL } from "@/lib/const/routes";
import { signCalendarToken } from "./signed-token";
import { rsvpManageLink } from "./rsvp-access";
import { formatEventWhen } from "@/lib/utils/event-time";
import { googleCalendarUrl } from "@/lib/utils/event-calendar";
import { DEFAULT_EVENT_TIMEZONE } from "@/lib/utils/datetime";
import { AUDIENCE_RSVP_STATUSES, type EventAudience } from "@/lib/const/rsvp";
import type { EventEmailKind, EventEmailProps } from "./email/templates/EventEmail";

const DELETED_EMAIL_SUFFIX = "@deleted.invalid";

const NEWS: Record<string, { kind: EventEmailKind; audience: EventAudience; viewGated: boolean }> = {
	"event.update": { kind: "update", audience: "ATTENDEES", viewGated: true },
	"event.changed": { kind: "changed", audience: "ATTENDEES", viewGated: true },
	"event.cancelled": { kind: "cancelled", audience: "ATTENDEES", viewGated: false },
	"event.reminder": { kind: "reminder", audience: "GOING", viewGated: true },
};

const newsEventSelect = {
	id: true,
	title: true,
	eventDateTime: true,
	eventEndDateTime: true,
	eventTimezone: true,
	location: true,
} as const;

function eventEmail(
	kind: EventEmailKind,
	event: {
		id: string;
		title: string | null;
		eventDateTime: Date;
		eventEndDateTime: Date | null;
		eventTimezone: string | null;
		location: string;
	},
	rsvp: { id: string; email: string; userId: string | null },
	body?: string,
): EventEmailProps & { to: string } {
	const title = event.title?.trim() || "the event";
	const tz = event.eventTimezone || DEFAULT_EVENT_TIMEZONE;
	const eventUrl = absoluteUrl(EVENT_DETAIL(event.id));
	const calendar = kind !== "cancelled";
	const calendarToken = calendar ? signCalendarToken(event.id) : null;
	return {
		to: rsvp.email,
		kind,
		eventTitle: title,
		when: formatEventWhen(event.eventDateTime, event.eventEndDateTime, tz),
		location: event.location,
		eventUrl,
		body: body ?? null,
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

/**
 * Notify members (bell + digest) and anonymous attendees (one-shot email) about an event
 * moment. Never throws. Skips @deleted.invalid addresses. View-gated kinds skip anonymous
 * mail when an unauthenticated visitor couldn't open the event.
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
		const statuses = [...AUDIENCE_RSVP_STATUSES[news.audience]];
		const anonymous = await prisma.rsvp.findMany({
			where: {
				eventId,
				userId: null,
				status: { in: statuses },
				NOT: { email: { endsWith: DELETED_EMAIL_SUFFIX } },
			},
			select: { id: true, email: true, userId: true },
		});
		if (anonymous.length === 0) return;

		if (news.viewGated) {
			const open = await requireViewableEvent(eventId, UNAUTHED_VIEWER);
			if (!open) return;
		}

		const event = await prisma.event.findUnique({ where: { id: eventId }, select: newsEventSelect });
		if (!event) return;
		const body = extra?.body;
		after(async () => {
			const sent = await sendEventEmails(anonymous.map((rsvp) => eventEmail(news.kind, event, rsvp, body)));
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
