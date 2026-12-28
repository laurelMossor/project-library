import { describe, test, expect } from "vitest";
import { buildIcs, eventCalendarFields, foldIcsLine, googleCalendarUrl, icsUtc } from "@/lib/utils/event-calendar";

const START = new Date("2026-12-13T03:00:00.000Z");
const END = new Date("2026-12-13T05:00:00.000Z");
const UPDATED = new Date("2026-12-01T12:00:00.000Z");

describe("icsUtc", () => {
	test("formats UTC without separators", () => {
		expect(icsUtc(START)).toBe("20261213T030000Z");
	});
});

describe("googleCalendarUrl", () => {
	test("puts UTC start and end in the dates param", () => {
		const url = googleCalendarUrl({
			title: "Zine night",
			start: START,
			end: END,
			location: "The Hall",
			url: "https://www.theprojectlibrary.com/events/evt-1",
		});
		expect(url.startsWith("https://calendar.google.com/calendar/render?")).toBe(true);
		expect(url).toContain("text=Zine+night");
		expect(url).toContain("dates=20261213T030000Z%2F20261213T050000Z");
		expect(url).toContain("location=The+Hall");
	});

	test("defaults the end to two hours after the start", () => {
		const url = googleCalendarUrl({ title: "Zine night", start: START });
		expect(url).toContain("dates=20261213T030000Z%2F20261213T050000Z");
	});

	test("a long description is cut to 1,000 characters", () => {
		const url = googleCalendarUrl({ title: "Zine night", start: START, description: "a".repeat(5000) });
		expect(new URL(url).searchParams.get("details")).toBe("a".repeat(1000) + "...");
	});

	test("a short description passes through", () => {
		const url = googleCalendarUrl({ title: "Zine night", start: START, description: "Bring a zine" });
		expect(new URL(url).searchParams.get("details")).toBe("Bring a zine");
	});
});

describe("foldIcsLine", () => {
	test("folds a line longer than 75 octets with a CRLF space", () => {
		const line = "DESCRIPTION:" + "x".repeat(80);
		const folded = foldIcsLine(line);
		const first = folded.split("\r\n")[0];
		expect(new TextEncoder().encode(first).length).toBeLessThanOrEqual(75);
		expect(folded).toContain("\r\n ");
	});
});

describe("buildIcs", () => {
	const ics = buildIcs({
		id: "evt-1",
		title: "Zine night, Portland",
		description: "Bring a zine.",
		location: "The Hall, Portland",
		start: START,
		end: END,
		url: "https://www.theprojectlibrary.com/events/evt-1",
		updatedAt: UPDATED,
	});

	test("uses CRLF, a project UID, and UTC times", () => {
		expect(ics.endsWith("\r\n")).toBe(true);
		expect(ics).toContain("UID:evt-1@theprojectlibrary.com");
		expect(ics).toContain("DTSTART:20261213T030000Z");
		expect(ics).toContain("DTEND:20261213T050000Z");
		expect(ics).toContain(`SEQUENCE:${Math.floor(UPDATED.getTime() / 1000)}`);
		expect(ics).toContain("STATUS:CONFIRMED");
	});

	test("escapes commas in text fields", () => {
		expect(ics).toContain("SUMMARY:Zine night\\, Portland");
		expect(ics).toContain("LOCATION:The Hall\\, Portland");
	});

	test("marks a cancelled event", () => {
		const cancelled = buildIcs({
			id: "evt-1",
			title: "Zine night",
			start: START,
			updatedAt: UPDATED,
			cancelled: true,
		});
		expect(cancelled).toContain("STATUS:CANCELLED");
	});

	test("defaults the end to two hours after the start", () => {
		const noEnd = buildIcs({
			id: "evt-1",
			title: "Zine night",
			start: START,
			updatedAt: UPDATED,
		});
		expect(noEnd).toContain("DTEND:20261213T050000Z");
	});

	test("keeps a long description in full (only the Google link is cut)", () => {
		const long = buildIcs({ id: "evt-1", title: "Zine night", description: "a".repeat(5000), start: START, updatedAt: UPDATED });
		expect(long.replace(/\r\n /g, "")).toContain("DESCRIPTION:" + "a".repeat(5000));
	});
});

describe("eventCalendarFields", () => {
	const start = new Date("2026-12-12T19:00:00Z");

	test("an untitled event is called Event; blank text is left out", () => {
		expect(eventCalendarFields({ title: "  ", content: "", location: null, eventDateTime: start }, "https://x/e"))
			.toEqual({ title: "Event", description: undefined, location: undefined, start, end: undefined, url: "https://x/e" });
	});

	test("the description and place pass through", () => {
		const fields = eventCalendarFields({ title: "Zine night", content: "Bring paper.", location: "The shop", eventDateTime: start, eventEndDateTime: null }, "u");
		expect(fields).toMatchObject({ title: "Zine night", description: "Bring paper.", location: "The shop", end: null });
	});
});
