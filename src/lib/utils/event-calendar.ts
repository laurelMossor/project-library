import { eventEndsAt } from "./event-time";
import { truncateText } from "./text";

/** UTC stamp for Google's `dates` param and ICS DTSTART/DTEND: `20261212T190000Z`. */
export function icsUtc(date: Date | string): string {
	return new Date(date).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

function escapeIcsText(value: string): string {
	return value
		.replace(/\\/g, "\\\\")
		.replace(/;/g, "\\;")
		.replace(/,/g, "\\,")
		.replace(/\r\n|\n|\r/g, "\\n");
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** RFC 5545: fold at 75 octets, continuation lines start with a space. */
export function foldIcsLine(line: string): string {
	const max = 75;
	const bytes = encoder.encode(line);
	if (bytes.length <= max) return line;
	const parts: string[] = [];
	let offset = 0;
	let limit = max;
	while (offset < bytes.length) {
		let end = Math.min(offset + limit, bytes.length);
		while (end > offset && (bytes[end] & 0xc0) === 0x80) end--;
		if (end === offset) end = Math.min(offset + limit, bytes.length);
		parts.push(decoder.decode(bytes.subarray(offset, end)));
		offset = end;
		limit = max - 1;
	}
	return parts.join("\r\n ");
}

export type CalendarFields = {
	title: string;
	description?: string;
	location?: string;
	start: Date | string;
	end?: Date | string | null;
	url?: string;
};

/** An event as calendar fields: the Add to calendar menu, the .ics download and event emails all use this. */
export function eventCalendarFields(
	event: {
		title: string | null;
		content?: string | null;
		location?: string | null;
		eventDateTime: Date | string;
		eventEndDateTime?: Date | string | null;
	},
	url: string,
): CalendarFields {
	return {
		title: event.title?.trim() || "Event",
		description: event.content || undefined,
		location: event.location || undefined,
		start: event.eventDateTime,
		end: event.eventEndDateTime,
		url,
	};
}

/** Google and some mail clients refuse or cut very long links, so the description is cut short there. */
const CALENDAR_DETAILS_MAX = 1000;

export function googleCalendarUrl(fields: CalendarFields): string {
	const start = new Date(fields.start);
	const end = eventEndsAt(fields.start, fields.end);
	const params = new URLSearchParams({
		action: "TEMPLATE",
		text: fields.title,
		dates: `${icsUtc(start)}/${icsUtc(end)}`,
	});
	if (fields.description) params.set("details", truncateText(fields.description, CALENDAR_DETAILS_MAX));
	if (fields.location) params.set("location", fields.location);
	if (fields.url) params.set("sprop", `website:${fields.url}`);
	return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export type IcsFields = CalendarFields & {
	id: string;
	updatedAt: Date | string;
	cancelled?: boolean;
};

/** A VEVENT. Times are UTC. UID is `<eventId>@theprojectlibrary.com`. SEQUENCE comes from `updatedAt`. */
export function buildIcs(fields: IcsFields): string {
	const start = new Date(fields.start);
	const end = eventEndsAt(fields.start, fields.end);
	const updatedAt = new Date(fields.updatedAt);
	const lines = [
		"BEGIN:VCALENDAR",
		"VERSION:2.0",
		"PRODID:-//The Project Library//Events//EN",
		"CALSCALE:GREGORIAN",
		"METHOD:PUBLISH",
		"BEGIN:VEVENT",
		`UID:${fields.id}@theprojectlibrary.com`,
		`DTSTAMP:${icsUtc(updatedAt)}`,
		`DTSTART:${icsUtc(start)}`,
		`DTEND:${icsUtc(end)}`,
		`SUMMARY:${escapeIcsText(fields.title)}`,
	];
	if (fields.description) lines.push(`DESCRIPTION:${escapeIcsText(fields.description)}`);
	if (fields.location) lines.push(`LOCATION:${escapeIcsText(fields.location)}`);
	if (fields.url) lines.push(`URL:${escapeIcsText(fields.url)}`);
	lines.push(
		`SEQUENCE:${Math.floor(updatedAt.getTime() / 1000)}`,
		`STATUS:${fields.cancelled ? "CANCELLED" : "CONFIRMED"}`,
		"END:VEVENT",
		"END:VCALENDAR",
	);
	return lines.map(foldIcsLine).join("\r\n") + "\r\n";
}
