import { describe, test, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/utils/server/prisma", () => ({
	prisma: {
		rsvp: { groupBy: vi.fn() },
		rsvpGuest: { count: vi.fn() },
		event: { findUnique: vi.fn() },
	},
}));

// rsvp.ts also imports the visibility gate, which reaches next-auth through the session util.
vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));

import { getRsvpCounts } from "@/lib/utils/server/rsvp";
import { prisma } from "@/lib/utils/server/prisma";

const groupBy = vi.mocked(prisma.rsvp.groupBy);
const guestCount = vi.mocked(prisma.rsvpGuest.count);
const eventFind = vi.mocked(prisma.event.findUnique);

beforeEach(() => {
	vi.clearAllMocks();
	eventFind.mockResolvedValue({ capacity: null } as never);
});

describe("getRsvpCounts", () => {
	test("goingTotal = GOING hosts + plus-ones; MAYBE excluded from capacity", async () => {
		groupBy.mockResolvedValue([
			{ status: "GOING", _count: { status: 3 } },
			{ status: "MAYBE", _count: { status: 2 } },
			{ status: "CANT_MAKE_IT", _count: { status: 1 } },
		] as never);
		guestCount.mockResolvedValue(2);

		const counts = await getRsvpCounts("ev1");

		expect(counts.going).toBe(3);
		expect(counts.maybe).toBe(2);
		expect(counts.cantMakeIt).toBe(1);
		expect(counts.total).toBe(6);
		expect(counts.attendees).toBe(5);
		expect(counts.guests).toBe(2);
		expect(counts.goingTotal).toBe(5);

		expect(guestCount).toHaveBeenCalledWith({
			where: { rsvp: { eventId: "ev1", status: "GOING" } },
		});
	});

	test("returns zeros when no RSVPs exist", async () => {
		groupBy.mockResolvedValue([] as never);
		guestCount.mockResolvedValue(0);

		const counts = await getRsvpCounts("ev-empty");

		expect(counts).toEqual({
			going: 0,
			maybe: 0,
			cantMakeIt: 0,
			waitlist: 0,
			attendees: 0,
			total: 0,
			guests: 0,
			goingTotal: 0,
			capacity: null,
			spotsLeft: null,
		});
	});

	test("spotsLeft and waitlist when the event has a capacity", async () => {
		groupBy.mockResolvedValue([
			{ status: "GOING", _count: { status: 3 } },
			{ status: "WAITLIST", _count: { status: 2 } },
		] as never);
		guestCount.mockResolvedValue(1);
		eventFind.mockResolvedValue({ capacity: 10 } as never);

		const counts = await getRsvpCounts("ev1");

		expect(counts.goingTotal).toBe(4);
		expect(counts.waitlist).toBe(2);
		expect(counts.capacity).toBe(10);
		expect(counts.spotsLeft).toBe(6);
	});

	test("spotsLeft is zero when the event is full", async () => {
		groupBy.mockResolvedValue([{ status: "GOING", _count: { status: 5 } }] as never);
		guestCount.mockResolvedValue(0);
		eventFind.mockResolvedValue({ capacity: 5 } as never);

		const counts = await getRsvpCounts("ev1");

		expect(counts.spotsLeft).toBe(0);
	});
});
