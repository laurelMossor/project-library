/** Default length used when an event has no end: calendar entries, "has it ended". */
export const DEFAULT_EVENT_DURATION_MS = 2 * 60 * 60 * 1000;

/** The zone an event is shown in when it has none of its own. */
export const DEFAULT_EVENT_TIMEZONE = "America/Los_Angeles";

/** The instant the event is over: its end, or two hours after the start. */
export function eventEndsAt(start: Date | string, end?: Date | string | null): Date {
	if (end != null && end !== "") return new Date(end);
	return new Date(new Date(start).getTime() + DEFAULT_EVENT_DURATION_MS);
}

/** True once the end has passed (or two hours after the start, if there is no end). */
export function hasEnded(start: Date | string, end?: Date | string | null, now = new Date()): boolean {
	return eventEndsAt(start, end).getTime() < now.getTime();
}

/** Prisma where for "not ended yet": the query form of `!hasEnded`. */
export function notEndedWhere(now = new Date()) {
	return {
		OR: [
			{ eventEndDateTime: { gte: now } },
			{ eventEndDateTime: null, eventDateTime: { gte: new Date(now.getTime() - DEFAULT_EVENT_DURATION_MS) } },
		],
	};
}

/**
 * Prisma where for "ended": the query form of `hasEnded`, and the exact complement of
 * `notEndedWhere` (`eventDateTime` is never null). Not `NOT notEndedWhere`: in SQL that is NULL
 * for an event with no end, which would drop it from both.
 */
export function endedWhere(now = new Date()) {
	return {
		OR: [
			{ eventEndDateTime: { lt: now } },
			{ eventEndDateTime: null, eventDateTime: { lt: new Date(now.getTime() - DEFAULT_EVENT_DURATION_MS) } },
		],
	};
}

function toMinute(value: Date | string | null | undefined): number | null {
	if (value == null || value === "") return null;
	const date = new Date(value);
	return Math.floor(date.getTime() / 60_000);
}

/**
 * Whether an event is open: published, not cancelled, not over. The one copy of that rule;
 * RSVPs, the waitlist, cancelling and "must cancel before delete" all read it.
 * When more than one applies, the first in this order wins: unpublished, cancelled, ended.
 */
export type EventOpenState = "open" | "unpublished" | "cancelled" | "ended";

export function eventOpenState(event: {
	status: string;
	cancelledAt?: Date | string | null;
	eventDateTime: Date | string;
	eventEndDateTime?: Date | string | null;
}, now = new Date()): EventOpenState {
	if (event.status !== "PUBLISHED") return "unpublished";
	if (event.cancelledAt) return "cancelled";
	if (hasEnded(event.eventDateTime, event.eventEndDateTime, now)) return "ended";
	return "open";
}

/** An open event with people Going / Maybe / waitlisted must be cancelled first, so they are told. */
export function needsCancelBeforeDelete(state: EventOpenState, attendeeCount: number): boolean {
	return state === "open" && attendeeCount > 0;
}

/** How far ahead the reminder goes out. The reminder sweep and the reminder reset share this. */
export const REMINDER_WINDOW_MS = 24 * 60 * 60 * 1000;

/** True when a start move should clear `reminderSentAt` so the 24h reminder can fire again. */
export function shouldClearEventReminder(nextStart: Date | string, now = new Date()): boolean {
	return new Date(nextStart).getTime() - now.getTime() > REMINDER_WINDOW_MS;
}

/**
 * Does this edit tell attendees ("event changed")? VISIBILITY_RULES §5.8.
 * - A moved start (to the minute): yes.
 * - A changed or cleared place (the location text): yes. Coordinates alone don't count.
 * - The end time, added, moved or removed: never. Attendees plan around when and where it starts.
 * Callers pass the saved values, so a cleared field arrives as "" or null, not the old value.
 */
export function eventNoticeWorthyChange(
	before: { eventDateTime: Date | string; location: string },
	after: { eventDateTime: Date | string; location: string },
): boolean {
	return toMinute(before.eventDateTime) !== toMinute(after.eventDateTime)
		|| before.location.trim() !== after.location.trim();
}

function timeParts(date: Date, timezone: string): { clock: string; dayPeriod: string } {
	const parts = new Intl.DateTimeFormat("en-US", {
		timeZone: timezone,
		hour: "numeric",
		minute: "2-digit",
		hour12: true,
	}).formatToParts(date);
	const hour = parts.find((p) => p.type === "hour")?.value ?? "";
	const minute = parts.find((p) => p.type === "minute")?.value ?? "";
	const dayPeriod = (parts.find((p) => p.type === "dayPeriod")?.value ?? "").toUpperCase();
	const clock = minute === "00" ? hour : `${hour}:${minute}`;
	return { clock, dayPeriod };
}

function weekdayDate(date: Date, timezone: string): string {
	return new Intl.DateTimeFormat("en-US", {
		timeZone: timezone,
		weekday: "short",
		month: "short",
		day: "numeric",
	}).format(date);
}

function tzAbbr(date: Date, timezone: string): string {
	return new Intl.DateTimeFormat("en-US", {
		timeZone: timezone,
		timeZoneName: "short",
	}).formatToParts(date).find((p) => p.type === "timeZoneName")?.value ?? "";
}

function dayKey(date: Date, timezone: string): string {
	return new Intl.DateTimeFormat("en-CA", {
		timeZone: timezone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(date);
}

/**
 * One line for when an event is: "Sat, Dec 12 · 7–9 PM PST".
 * With no end, the range is dropped: "Sat, Dec 12 · 7 PM PST".
 */
export function formatEventWhen(
	start: Date | string,
	end: Date | string | null | undefined,
	timezone: string,
): string {
	const startDate = new Date(start);
	const endDate = end == null || end === "" ? null : new Date(end);
	const abbr = tzAbbr(startDate, timezone);
	const startTime = timeParts(startDate, timezone);
	const date = weekdayDate(startDate, timezone);

	if (!endDate) {
		return `${date} · ${startTime.clock} ${startTime.dayPeriod} ${abbr}`.trim();
	}

	const endTime = timeParts(endDate, timezone);
	if (dayKey(startDate, timezone) === dayKey(endDate, timezone)) {
		const range = startTime.dayPeriod === endTime.dayPeriod
			? `${startTime.clock}–${endTime.clock} ${endTime.dayPeriod}`
			: `${startTime.clock} ${startTime.dayPeriod}–${endTime.clock} ${endTime.dayPeriod}`;
		return `${date} · ${range} ${abbr}`.trim();
	}

	return `${date} · ${startTime.clock} ${startTime.dayPeriod} – ${weekdayDate(endDate, timezone)} · ${endTime.clock} ${endTime.dayPeriod} ${abbr}`.trim();
}
