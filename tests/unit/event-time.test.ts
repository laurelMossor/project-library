import { describe, test, expect } from "vitest";
import { DEFAULT_EVENT_DURATION_MS, endedWhere, eventEndsAt, eventNoticeWorthyChange, eventOpenState, formatEventWhen, hasEnded, needsCancelBeforeDelete, notEndedWhere, shouldClearEventReminder } from "@/lib/utils/event-time";

const START = new Date("2026-12-13T03:00:00.000Z"); // Sat, Dec 12 · 7 PM PST
const END = new Date("2026-12-13T05:00:00.000Z"); // 9 PM PST
const TZ = "America/Los_Angeles";

describe("eventEndsAt", () => {
	test("uses the explicit end", () => {
		expect(eventEndsAt(START, END).getTime()).toBe(END.getTime());
	});

	test("defaults to two hours after the start", () => {
		expect(eventEndsAt(START, null).getTime()).toBe(START.getTime() + DEFAULT_EVENT_DURATION_MS);
	});
});

describe("hasEnded", () => {
	test("is true two hours after a start with no end", () => {
		const now = new Date(START.getTime() + DEFAULT_EVENT_DURATION_MS + 1);
		expect(hasEnded(START, null, now)).toBe(true);
	});

	test("is false an hour after a start with no end", () => {
		const now = new Date(START.getTime() + 60 * 60_000);
		expect(hasEnded(START, null, now)).toBe(false);
	});

	test("uses the explicit end", () => {
		expect(hasEnded(START, END, new Date("2026-12-13T04:00:00.000Z"))).toBe(false);
		expect(hasEnded(START, END, new Date("2026-12-13T05:00:01.000Z"))).toBe(true);
	});
});

describe("notEndedWhere", () => {
	// The query must flip at the same instant `hasEnded` does.
	const boundaries = (now: Date) => {
		const [withEnd, withoutEnd] = notEndedWhere(now).OR;
		return {
			endFrom: (withEnd.eventEndDateTime as { gte: Date }).gte,
			startFrom: (withoutEnd.eventDateTime as { gte: Date }).gte,
		};
	};

	test("with an end, the earliest end kept is the last one not ended", () => {
		const now = END;
		const { endFrom } = boundaries(now);
		expect(hasEnded(START, endFrom, now)).toBe(false);
		expect(hasEnded(START, new Date(endFrom.getTime() - 1), now)).toBe(true);
	});

	test("without an end, the earliest start kept is two hours back", () => {
		const now = END;
		const { startFrom } = boundaries(now);
		expect(startFrom.getTime()).toBe(now.getTime() - DEFAULT_EVENT_DURATION_MS);
		expect(hasEnded(startFrom, null, now)).toBe(false);
		expect(hasEnded(new Date(startFrom.getTime() - 1), null, now)).toBe(true);
	});
});

describe("endedWhere", () => {
	// Evaluate the two wheres on a row, the way Postgres would (a null column fails any comparison).
	type Cond = { eventEndDateTime?: null | { gte?: Date; lt?: Date }; eventDateTime?: { gte?: Date; lt?: Date } };
	const cmp = (value: Date | null, c: { gte?: Date; lt?: Date }) =>
		value !== null && (c.gte ? value >= c.gte : true) && (c.lt ? value < c.lt : true);
	const holds = (row: { start: Date; end: Date | null }, where: { OR: Cond[] }) => where.OR.some((cond) =>
		(cond.eventEndDateTime === undefined || (cond.eventEndDateTime === null ? row.end === null : cmp(row.end, cond.eventEndDateTime)))
		&& (cond.eventDateTime === undefined || cmp(row.start, cond.eventDateTime)));

	const now = END;
	const ms = (d: Date, delta: number) => new Date(d.getTime() + delta);
	const rows = [
		{ start: START, end: now },
		{ start: START, end: ms(now, -1) },
		{ start: START, end: ms(now, 1) },
		{ start: ms(now, -DEFAULT_EVENT_DURATION_MS), end: null },
		{ start: ms(now, -DEFAULT_EVENT_DURATION_MS - 1), end: null },
		{ start: ms(now, 60_000), end: null },
	];

	test("is exactly the complement of notEndedWhere, on the boundaries", () => {
		for (const row of rows) {
			expect(holds(row, endedWhere(now))).toBe(!holds(row, notEndedWhere(now)));
		}
	});

	test("agrees with hasEnded", () => {
		for (const row of rows) {
			expect(holds(row, endedWhere(now))).toBe(hasEnded(row.start, row.end, now));
		}
	});
});

describe("formatEventWhen", () => {
	test("formats a same-day range", () => {
		expect(formatEventWhen(START, END, TZ)).toBe("Sat, Dec 12 · 7–9 PM PST");
	});

	test("drops the range when there is no end", () => {
		expect(formatEventWhen(START, null, TZ)).toBe("Sat, Dec 12 · 7 PM PST");
	});

	test("keeps both meridiems when they differ", () => {
		const morning = new Date("2026-12-13T18:00:00.000Z"); // 10 AM PST
		const afternoon = new Date("2026-12-13T21:00:00.000Z"); // 1 PM PST
		expect(formatEventWhen(morning, afternoon, TZ)).toBe("Sun, Dec 13 · 10 AM–1 PM PST");
	});
});

describe("eventOpenState", () => {
	const open = {
		status: "PUBLISHED",
		cancelledAt: null,
		eventDateTime: new Date("2099-01-01T18:00:00Z"),
		eventEndDateTime: null,
	};
	const past = new Date("2000-01-01T18:00:00Z");

	test("a published, uncancelled, upcoming event is open", () => {
		expect(eventOpenState(open)).toBe("open");
	});

	test("each closed state", () => {
		expect(eventOpenState({ ...open, status: "DRAFT" })).toBe("unpublished");
		expect(eventOpenState({ ...open, cancelledAt: new Date() })).toBe("cancelled");
		expect(eventOpenState({ ...open, eventDateTime: past })).toBe("ended");
	});

	test("unpublished wins over cancelled, and cancelled over ended", () => {
		expect(eventOpenState({ ...open, status: "DRAFT", cancelledAt: new Date(), eventDateTime: past })).toBe("unpublished");
		expect(eventOpenState({ ...open, cancelledAt: new Date(), eventDateTime: past })).toBe("cancelled");
	});

	test("an event still running is open; its end decides", () => {
		const now = new Date("2030-01-01T20:00:00Z");
		expect(eventOpenState({ ...open, eventDateTime: new Date("2030-01-01T10:00:00Z"), eventEndDateTime: new Date("2030-01-01T22:00:00Z") }, now)).toBe("open");
	});
});

describe("needsCancelBeforeDelete", () => {
	test("only an open event with attendees", () => {
		expect(needsCancelBeforeDelete("open", 3)).toBe(true);
		expect(needsCancelBeforeDelete("open", 0)).toBe(false);
		expect(needsCancelBeforeDelete("cancelled", 3)).toBe(false);
		expect(needsCancelBeforeDelete("unpublished", 3)).toBe(false);
		expect(needsCancelBeforeDelete("ended", 3)).toBe(false);
	});
});

describe("eventNoticeWorthyChange", () => {
	const before = { eventDateTime: START, location: "The shop" };

	test("a start moved to the minute, a changed place or a cleared place counts", () => {
		expect(eventNoticeWorthyChange(before, { ...before, eventDateTime: new Date(START.getTime() + 60_000) })).toBe(true);
		expect(eventNoticeWorthyChange(before, { ...before, location: "The hall" })).toBe(true);
		expect(eventNoticeWorthyChange(before, { ...before, location: "" })).toBe(true);
	});

	test("a sub-minute start change, whitespace around the place, or nothing changed does not count", () => {
		expect(eventNoticeWorthyChange(before, { ...before, eventDateTime: new Date(START.getTime() + 15_000) })).toBe(false);
		expect(eventNoticeWorthyChange(before, { ...before, location: "  The shop " })).toBe(false);
		expect(eventNoticeWorthyChange(before, before)).toBe(false);
	});

	test("the end time is not compared at all (finding 12: end-time changes never notify)", () => {
		// The rule's type takes no end time; a full event row passed in still can't notify on one.
		const withEnd: { eventDateTime: Date; location: string; eventEndDateTime: Date | null } = { ...before, eventEndDateTime: END };
		const cleared: typeof withEnd = { ...withEnd, eventEndDateTime: null };
		const moved: typeof withEnd = { ...withEnd, eventEndDateTime: new Date(END.getTime() + 3_600_000) };
		expect(eventNoticeWorthyChange(withEnd, cleared)).toBe(false);
		expect(eventNoticeWorthyChange(withEnd, moved)).toBe(false);
	});
});

describe("shouldClearEventReminder", () => {
	test("is true only when the new start is more than 24 hours away", () => {
		const now = new Date("2026-12-22T12:00:00Z");
		expect(shouldClearEventReminder(new Date("2026-12-24T12:00:01Z"), now)).toBe(true);
		expect(shouldClearEventReminder(new Date("2026-12-23T12:00:00Z"), now)).toBe(false);
		expect(shouldClearEventReminder(new Date("2026-12-22T18:00:00Z"), now)).toBe(false);
	});
});
