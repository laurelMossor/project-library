/**
 * notifyEventAttendees splits members (emitActivity) from anonymous RSVPs (after() email).
 */
import { describe, test, expect, vi, beforeEach } from "vitest";

vi.mock("next/server", () => ({ after: (fn: () => unknown) => { void fn(); } }));

vi.mock("@/lib/utils/server/prisma", () => ({
	prisma: {
		rsvp: { findMany: vi.fn(), count: vi.fn() },
		event: { findUnique: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
	},
}));
vi.mock("@/lib/utils/server/activity", () => ({ emitActivity: vi.fn() }));
vi.mock("@/lib/utils/server/permission", () => ({ canPostAsPage: vi.fn() }));
vi.mock("@/lib/utils/server/visibility", () => ({
	requireViewableEvent: vi.fn(),
	UNAUTHED_VIEWER: { userId: null },
}));
vi.mock("@/lib/utils/server/email/emails", () => ({ sendEventEmails: vi.fn() }));
vi.mock("@/lib/utils/server/log", () => ({ logAction: vi.fn() }));
vi.mock("@/lib/utils/server/url", () => ({ absoluteUrl: (path: string) => `https://x${path}` }));
vi.mock("@/lib/utils/server/signed-token", () => ({ signCalendarToken: () => "tok" }));
vi.mock("@/lib/utils/server/rsvp-access", () => ({ rsvpManageLink: () => "/manage" }));

import { countCancellationAudience, eventEmailFor, notifyEventAttendees, notifyEventPeople, notifySpotOpened, sendDueEventReminders } from "@/lib/utils/server/event-news";
import { canPostAsPage } from "@/lib/utils/server/permission";
import { emitActivity } from "@/lib/utils/server/activity";
import { prisma } from "@/lib/utils/server/prisma";
import { requireViewableEvent } from "@/lib/utils/server/visibility";
import { sendEventEmails } from "@/lib/utils/server/email/emails";

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(requireViewableEvent).mockResolvedValue({ id: "ev1" } as never);
	vi.mocked(prisma.event.findUnique).mockResolvedValue({
		id: "ev1",
		status: "PUBLISHED",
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

		await notifyEventAttendees("event.update", "ev1", "host", { body: "Bring snacks" });

		expect(emitActivity).toHaveBeenCalledWith(
			"event.update",
			{ type: "USER", id: "host" },
			{ type: "EVENT", id: "ev1" },
			{ type: "EVENT", id: "ev1" },
			{ authorUserId: "host" },
		);
		expect(sendEventEmails).toHaveBeenCalledWith([
			expect.objectContaining({ to: "ana@x.com", kind: "update", body: "Bring snacks" }),
		]);
	});

	// Rule 10: an RSVP keeps the event, so a guest hears its news even when a stranger couldn't open it.
	test("emails anonymous attendees even when a stranger can't open the event", async () => {
		vi.mocked(prisma.rsvp.findMany).mockResolvedValue([{ id: "r1", email: "ana@x.com", userId: null }] as never);
		vi.mocked(requireViewableEvent).mockResolvedValue(null);

		await notifyEventAttendees("event.update", "ev1", "host");

		expect(requireViewableEvent).not.toHaveBeenCalled();
		expect(sendEventEmails).toHaveBeenCalledWith([
			expect.objectContaining({ to: "ana@x.com", kind: "update" }),
		]);
	});

	test("cancellation emails carry no calendar links and no Change your RSVP line", async () => {
		vi.mocked(prisma.rsvp.findMany).mockResolvedValue([{ id: "r1", email: "ana@x.com", userId: null, status: "GOING" }] as never);
		vi.mocked(prisma.event.findUnique).mockResolvedValue({ ...openEvent, cancelledAt: new Date() } as never);

		await notifyEventAttendees("event.cancelled", "ev1", "host");

		expect(sendEventEmails).toHaveBeenCalledWith([
			expect.objectContaining({ to: "ana@x.com", kind: "cancelled", googleUrl: null, icsUrl: null, manageUrl: null, isMember: false }),
		]);
	});
});

const openEvent = {
	id: "ev1",
	status: "PUBLISHED" as const,
	title: "Zine night",
	content: "Bring paper.",
	eventDateTime: new Date("2099-01-01T18:00:00Z"),
	eventEndDateTime: null,
	eventTimezone: "America/Los_Angeles",
	location: "The shop",
	cancelledAt: null,
};

describe("eventEmailFor", () => {
	const guest = { id: "r1", email: "ana@x.com", userId: null, status: "GOING" as const, name: "Ana B." };
	const member = { ...guest, userId: "u1" };

	test("a guest's event link is their signed link, and an open event offers calendar and Change your RSVP", () => {
		const email = eventEmailFor("confirmation", openEvent, guest);
		expect(email.eventUrl).toBe("https://x/manage");
		expect(email.manageUrl).toBe("https://x/manage");
		expect(email.googleUrl).toBeTruthy();
		expect(email.icsUrl).toBe("https://x/api/events/ev1/calendar?t=tok");
	});

	test("confirmations and spot-opened emails say the name; news doesn't", () => {
		expect(eventEmailFor("confirmation", openEvent, guest).name).toBe("Ana B.");
		expect(eventEmailFor("spot_opened", openEvent, guest).name).toBe("Ana B.");
		expect(eventEmailFor("update", openEvent, guest).name).toBeNull();
	});

	test("waitlist and can't-make-it get no calendar links", () => {
		expect(eventEmailFor("confirmation", openEvent, { ...guest, status: "WAITLIST" }).googleUrl).toBeNull();
		expect(eventEmailFor("confirmation", openEvent, { ...guest, status: "CANT_MAKE_IT" }).icsUrl).toBeNull();
	});

	test("a cancelled event gets no calendar links and no manage line", () => {
		const email = eventEmailFor("cancelled", { ...openEvent, cancelledAt: new Date() }, guest);
		expect(email.googleUrl).toBeNull();
		expect(email.manageUrl).toBeNull();
		expect(email.eventUrl).toBe("https://x/manage");
	});

	test("an ended event's members get no manage line", () => {
		const ended = { ...openEvent, eventDateTime: new Date("2000-01-01T18:00:00Z") };
		const email = eventEmailFor("update", ended, member);
		expect(email.isMember).toBe(false);
		expect(email.manageUrl).toBeNull();
		expect(email.eventUrl).toBe("https://x/events/ev1");
	});
});

describe("countCancellationAudience", () => {
	test("counts every attendee but the canceller, guests included", async () => {
		vi.mocked(prisma.rsvp.count).mockResolvedValue(3 as never);
		expect(await countCancellationAudience("ev1", "host")).toBe(3);
		expect(prisma.rsvp.count).toHaveBeenCalledWith({
			where: expect.objectContaining({
				eventId: "ev1",
				OR: [{ userId: null }, { userId: { not: "host" } }],
				NOT: { email: { endsWith: "@deleted.invalid" } },
			}),
		});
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

// VISIBILITY_RULES §5.3: an event notice names the person who acted, or the event's page only when
// the event speaks as that page and they may speak for it. Never the profile switcher's page.
describe("who an event notice names", () => {
	const actorOf = () => vi.mocked(emitActivity).mock.calls[0][1];

	beforeEach(() => {
		vi.mocked(prisma.rsvp.findMany).mockResolvedValue([]);
		vi.mocked(canPostAsPage).mockImplementation(async (userId: string) => userId === "editor");
	});

	test("a change on a personal event names the person, whatever page they could speak for", async () => {
		vi.mocked(prisma.event.findUnique).mockResolvedValue({ ...openEvent, asPageId: null } as never);
		await notifyEventAttendees("event.cancelled", "ev1", "editor");
		expect(actorOf()).toEqual({ type: "USER", id: "editor" });
		expect(canPostAsPage).not.toHaveBeenCalled();
	});

	test("a change on a page-voiced event names the page when an editor of it acted", async () => {
		vi.mocked(prisma.event.findUnique).mockResolvedValue({ ...openEvent, asPageId: "guild" } as never);
		await notifyEventAttendees("event.changed", "ev1", "editor");
		expect(actorOf()).toEqual({ type: "PAGE", id: "guild" });
		expect(vi.mocked(emitActivity).mock.calls[0][4]).toEqual({ authorUserId: "editor" });
	});

	test("a host who isn't an editor of the page is named as themselves", async () => {
		vi.mocked(prisma.event.findUnique).mockResolvedValue({ ...openEvent, asPageId: "guild" } as never);
		await notifyEventAttendees("event.cancelled", "ev1", "cohost");
		expect(actorOf()).toEqual({ type: "USER", id: "cohost" });
	});

	test("an update always names its author (§5.5)", async () => {
		vi.mocked(prisma.event.findUnique).mockResolvedValue({ ...openEvent, asPageId: "guild" } as never);
		await notifyEventAttendees("event.update", "ev1", "editor", { body: "hi" });
		expect(actorOf()).toEqual({ type: "USER", id: "editor" });
	});

	test("the reminder names no one", async () => {
		vi.mocked(prisma.event.findUnique).mockResolvedValue({ ...openEvent, asPageId: "guild" } as never);
		await notifyEventAttendees("event.reminder", "ev1", null);
		expect(actorOf()).toEqual({ type: "ANON", label: "Reminder" });
		expect(vi.mocked(emitActivity).mock.calls[0][4]).toBeUndefined();
	});
});

describe("notifyEventPeople", () => {
	test("reads the event once, works out each inviter once, and tells each recipient", async () => {
		vi.mocked(prisma.event.findUnique).mockResolvedValue({ asPageId: "guild" } as never);
		vi.mocked(canPostAsPage).mockImplementation(async (userId: string) => userId === "editor");

		await notifyEventPeople("event.invited", "ev1", [
			{ actorUserId: "editor", recipientUserId: "a" },
			{ actorUserId: "editor", recipientUserId: "b" },
			{ actorUserId: "cohost", recipientUserId: "c" },
		]);

		expect(prisma.event.findUnique).toHaveBeenCalledTimes(1);
		expect(canPostAsPage).toHaveBeenCalledTimes(2);
		const calls = vi.mocked(emitActivity).mock.calls;
		expect(calls.map((c) => [c[1], c[2], c[4]])).toEqual([
			[{ type: "PAGE", id: "guild" }, { type: "USER", id: "a" }, { authorUserId: "editor" }],
			[{ type: "PAGE", id: "guild" }, { type: "USER", id: "b" }, { authorUserId: "editor" }],
			[{ type: "USER", id: "cohost" }, { type: "USER", id: "c" }, { authorUserId: "cohost" }],
		]);
	});

	test("sends nothing for an empty list", async () => {
		await notifyEventPeople("event.host_added", "ev1", []);
		expect(prisma.event.findUnique).not.toHaveBeenCalled();
		expect(emitActivity).not.toHaveBeenCalled();
	});
});

describe("notifySpotOpened", () => {
	const event = { id: "ev1", userId: "owner", asPageId: "guild" };

	test("a member gets a bell from the event's page, then the hosts hear they're going", async () => {
		await notifySpotOpened(event, [{ id: "r1", userId: "ana", name: "Ana", email: "ana@x.com" }]);

		const calls = vi.mocked(emitActivity).mock.calls;
		expect(calls.map((c) => [c[0], c[1], c[2]])).toEqual([
			["rsvp.spot_opened", { type: "PAGE", id: "guild" }, { type: "USER", id: "ana" }],
			["rsvp.going", { type: "USER", id: "ana" }, { type: "EVENT", id: "ev1" }],
		]);
		expect(sendEventEmails).not.toHaveBeenCalled();
	});

	test("a guest gets the spot-opened email instead of a bell", async () => {
		vi.mocked(sendEventEmails).mockResolvedValue({ ok: true } as never);
		await notifySpotOpened(event, [{ id: "r2", userId: null, name: "Bo", email: "bo@x.com" }]);

		await vi.waitFor(() => expect(sendEventEmails).toHaveBeenCalledWith([
			expect.objectContaining({ to: "bo@x.com", kind: "spot_opened" }),
		]));
		expect(vi.mocked(emitActivity).mock.calls.map((c) => [c[0], c[1]])).toEqual([
			["rsvp.going", { type: "ANON", label: "Bo" }],
		]);
	});
});
