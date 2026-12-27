/**
 * Calendar download: viewable or a matching token; cancelled events ship STATUS:CANCELLED.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/utils/server/prisma", () => ({
	prisma: { event: { findUnique: vi.fn() } },
}));
vi.mock("@/lib/utils/server/visibility", () => ({
	requireViewableEvent: vi.fn(),
	UNAUTHED_VIEWER: { userId: null },
}));

process.env.UNSUBSCRIBE_SECRET = "test-unsub-secret";

const { signCalendarToken } = await import("@/lib/utils/server/signed-token");
const { getEventForCalendar } = await import("@/lib/utils/server/event-ics");
const { requireViewableEvent, UNAUTHED_VIEWER } = await import("@/lib/utils/server/visibility");
const { prisma } = await import("@/lib/utils/server/prisma");
const { buildIcs } = await import("@/lib/utils/event-calendar");

const ROW = {
	id: "ev1",
	title: "Zine night",
	content: "Bring a zine.",
	eventDateTime: new Date("2027-01-01T19:00:00Z"),
	eventEndDateTime: null,
	location: "The Hall",
	updatedAt: new Date("2026-12-01T12:00:00Z"),
	cancelledAt: new Date("2026-12-20T12:00:00Z"),
};

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(prisma.event.findUnique).mockResolvedValue(ROW as never);
});

describe("getEventForCalendar", () => {
	test("returns the event when the viewer can open it", async () => {
		vi.mocked(requireViewableEvent).mockResolvedValue({ id: "ev1" } as never);
		expect(await getEventForCalendar("ev1", UNAUTHED_VIEWER, null)).toMatchObject({ id: "ev1", cancelledAt: ROW.cancelledAt });
	});

	test("returns the event with a matching calendar token even when hidden", async () => {
		vi.mocked(requireViewableEvent).mockResolvedValue(null);
		const row = await getEventForCalendar("ev1", UNAUTHED_VIEWER, signCalendarToken("ev1"));
		expect(row).toMatchObject({ id: "ev1" });
	});

	test("a hidden event without a matching token is null", async () => {
		vi.mocked(requireViewableEvent).mockResolvedValue(null);
		expect(await getEventForCalendar("ev1", UNAUTHED_VIEWER, signCalendarToken("other"))).toBeNull();
		expect(prisma.event.findUnique).not.toHaveBeenCalled();
	});

	test("a cancelled event's calendar payload marks STATUS:CANCELLED", async () => {
		vi.mocked(requireViewableEvent).mockResolvedValue({ id: "ev1" } as never);
		const event = await getEventForCalendar("ev1", UNAUTHED_VIEWER, null);
		const ics = buildIcs({
			id: event!.id,
			title: event!.title || "Event",
			start: event!.eventDateTime,
			end: event!.eventEndDateTime,
			updatedAt: event!.updatedAt,
			cancelled: Boolean(event!.cancelledAt),
		});
		expect(ics).toContain("STATUS:CANCELLED");
	});
});
