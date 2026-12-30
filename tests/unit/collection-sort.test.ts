/** My events' Hosting tab sorts a short list in hand into the Events order. */
import { describe, test, expect } from "vitest";
import { sortUpcomingFirst } from "@/lib/utils/collection";
import type { EventItem } from "@/lib/types/event";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const now = Date.now();

const event = (id: string, start: number, end: number | null = null) =>
	({ type: "event", id, eventDateTime: new Date(start), eventEndDateTime: end === null ? null : new Date(end) }) as unknown as EventItem;

describe("sortUpcomingFirst", () => {
	test("upcoming soonest first, events under way among them, then ended most recent first", () => {
		const items = [
			event("ended-last-week", now - 7 * DAY),
			event("next-week", now + 7 * DAY),
			event("ended-yesterday", now - DAY),
			event("under-way-for-days", now - 3 * DAY, now + DAY),
			event("tomorrow", now + DAY),
			event("just-started", now - HOUR),
			event("over-three-hours-ago", now - 3 * HOUR),
		];
		expect(sortUpcomingFirst(items).map((e) => e.id)).toEqual([
			"under-way-for-days",
			"just-started",
			"tomorrow",
			"next-week",
			"over-three-hours-ago",
			"ended-yesterday",
			"ended-last-week",
		]);
	});

	test("leaves the list it was given as it was", () => {
		const items = [event("b", now + 2 * DAY), event("a", now + DAY)];
		sortUpcomingFirst(items);
		expect(items.map((e) => e.id)).toEqual(["b", "a"]);
	});
});
