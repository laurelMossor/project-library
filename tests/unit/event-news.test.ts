/**
 * notifyEventAttendees splits members (emitActivity) from anonymous RSVPs (after() email).
 */
import { describe, test, expect, vi, beforeEach } from "vitest";

vi.mock("next/server", () => ({ after: (fn: () => unknown) => { void fn(); } }));

vi.mock("@/lib/utils/server/prisma", () => ({
	prisma: {
		rsvp: { findMany: vi.fn() },
		event: { findUnique: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
	},
}));
vi.mock("@/lib/utils/server/activity", () => ({ emitActivity: vi.fn() }));
vi.mock("@/lib/utils/server/visibility", () => ({
	requireViewableEvent: vi.fn(),
	UNAUTHED_VIEWER: { userId: null },
}));
vi.mock("@/lib/utils/server/email/emails", () => ({ sendEventEmails: vi.fn() }));
vi.mock("@/lib/utils/server/log", () => ({ logAction: vi.fn() }));
vi.mock("@/lib/utils/server/url", () => ({ absoluteUrl: (path: string) => `https://x${path}` }));
vi.mock("@/lib/utils/server/signed-token", () => ({ signCalendarToken: () => "tok" }));
vi.mock("@/lib/utils/server/rsvp-access", () => ({ rsvpManageLink: () => "/manage" }));

import { notifyEventAttendees, sendDueEventReminders } from "@/lib/utils/server/event-news";
import { emitActivity } from "@/lib/utils/server/activity";
import { prisma } from "@/lib/utils/server/prisma";
import { requireViewableEvent } from "@/lib/utils/server/visibility";
import { sendEventEmails } from "@/lib/utils/server/email/emails";

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(requireViewableEvent).mockResolvedValue({ id: "ev1" } as never);
	vi.mocked(prisma.event.findUnique).mockResolvedValue({
		id: "ev1",
		title: "Zine night",
		eventDateTime: new Date("2099-01-01T18:00:00Z"),
		eventEndDateTime: null,
		eventTimezone: "America/Los_Angeles",
		location: "The shop",
	} as never);
	vi.mocked(sendEventEmails).mockResolvedValue({ ok: true });
});

describe("notifyEventAttendees", () => {
	test("emits to members and emails anonymous attendees", async () => {
		vi.mocked(prisma.rsvp.findMany).mockResolvedValue([
			{ id: "r1", email: "ana@x.com", userId: null },
		] as never);

		await notifyEventAttendees("event.update", "ev1", { type: "USER", id: "host" }, { body: "Bring snacks" });

		expect(emitActivity).toHaveBeenCalledWith(
			"event.update",
			{ type: "USER", id: "host" },
			{ type: "EVENT", id: "ev1" },
			{ type: "EVENT", id: "ev1" },
			expect.objectContaining({ body: "Bring snacks" }),
		);
		expect(sendEventEmails).toHaveBeenCalledWith([
			expect.objectContaining({ to: "ana@x.com", kind: "update", body: "Bring snacks" }),
		]);
	});

	test("skips anonymous email when the event is view-gated and unopenable", async () => {
		vi.mocked(prisma.rsvp.findMany).mockResolvedValue([{ id: "r1", email: "ana@x.com", userId: null }] as never);
		vi.mocked(requireViewableEvent).mockResolvedValue(null);

		await notifyEventAttendees("event.update", "ev1", { type: "USER", id: "host" });

		expect(emitActivity).toHaveBeenCalled();
		expect(sendEventEmails).not.toHaveBeenCalled();
	});

	test("cancellation is not view-gated for anonymous mail", async () => {
		vi.mocked(prisma.rsvp.findMany).mockResolvedValue([{ id: "r1", email: "ana@x.com", userId: null }] as never);
		vi.mocked(requireViewableEvent).mockResolvedValue(null);

		await notifyEventAttendees("event.cancelled", "ev1", { type: "USER", id: "host" });

		expect(requireViewableEvent).not.toHaveBeenCalled();
		expect(sendEventEmails).toHaveBeenCalledWith([
			expect.objectContaining({ to: "ana@x.com", kind: "cancelled" }),
		]);
	});
});

describe("sendDueEventReminders", () => {
	const now = new Date("2026-12-22T18:00:00Z");

	test("claims due events and notifies Going attendees", async () => {
		vi.mocked(prisma.event.findMany).mockResolvedValue([{ id: "ev1" }, { id: "ev2" }] as never);
		vi.mocked(prisma.event.updateMany)
			.mockResolvedValueOnce({ count: 1 } as never)
			.mockResolvedValueOnce({ count: 0 } as never);
		vi.mocked(prisma.rsvp.findMany).mockResolvedValue([]);

		const result = await sendDueEventReminders(now);

		expect(prisma.event.findMany).toHaveBeenCalledWith(expect.objectContaining({
			where: expect.objectContaining({
				status: "PUBLISHED",
				cancelledAt: null,
				reminderSentAt: null,
				eventDateTime: { gt: now, lte: new Date(now.getTime() + 24 * 60 * 60 * 1000) },
			}),
		}));
		expect(result.claimed).toBe(1);
		expect(emitActivity).toHaveBeenCalledTimes(1);
		expect(emitActivity).toHaveBeenCalledWith(
			"event.reminder",
			{ type: "ANON", label: "Reminder" },
			{ type: "EVENT", id: "ev1" },
			{ type: "EVENT", id: "ev1" },
			undefined,
		);
	});
});
