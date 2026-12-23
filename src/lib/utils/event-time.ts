/** Default length used when an event has no end: calendar entries, "has it ended". */
export const DEFAULT_EVENT_DURATION_MS = 2 * 60 * 60 * 1000;

function toDate(value: Date | string): Date {
	return value instanceof Date ? value : new Date(value);
}

/** The instant the event is over: its end, or two hours after the start. */
export function eventEndsAt(start: Date | string, end?: Date | string | null): Date {
	if (end != null && end !== "") return toDate(end);
	return new Date(toDate(start).getTime() + DEFAULT_EVENT_DURATION_MS);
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

function toMinute(value: Date | string | null | undefined): number | null {
	if (value == null || value === "") return null;
	const date = toDate(value);
	return Math.floor(date.getTime() / 60_000);
}

/**
 * True when a published, uncancelled, not-yet-ended event still has people Going / Maybe / waitlisted.
 * Delete must cancel first so those people are told.
 */
export function needsCancelBeforeDelete(event: {
	status: string;
	cancelledAt?: Date | string | null;
	eventDateTime: Date | string;
	eventEndDateTime?: Date | string | null;
	attendeeCount: number;
}, now = new Date()): boolean {
	if (event.status !== "PUBLISHED") return false;
	if (event.cancelledAt) return false;
	if (hasEnded(event.eventDateTime, event.eventEndDateTime, now)) return false;
	return event.attendeeCount > 0;
}

const REMINDER_WINDOW_MS = 24 * 60 * 60 * 1000;

/** True when a start move should clear `reminderSentAt` so the 24h reminder can fire again. */
export function shouldClearEventReminder(nextStart: Date | string, now = new Date()): boolean {
	return toDate(nextStart).getTime() - now.getTime() > REMINDER_WINDOW_MS;
}

/** Start or end (to the minute) or the location text changed. Coordinates alone don't count. */
export function eventNoticeWorthyChange(
	before: { eventDateTime: Date | string; eventEndDateTime?: Date | string | null; location: string },
	after: { eventDateTime: Date | string; eventEndDateTime?: Date | string | null; location: string },
): boolean {
	return toMinute(before.eventDateTime) !== toMinute(after.eventDateTime)
		|| toMinute(before.eventEndDateTime) !== toMinute(after.eventEndDateTime)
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
	const startDate = toDate(start);
	const endDate = end == null || end === "" ? null : toDate(end);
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
