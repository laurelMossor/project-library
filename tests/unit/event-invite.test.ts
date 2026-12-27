/**
 * Event invites (§5.7): hosts invite a profile (bell) or an address (email with a signed link).
 * An address that belongs to an account stays an email row, claimed for it. Nothing is sent on a
 * draft; publishing sends what's waiting, once. Removing cancels (the daily cap still counts it),
 * and inviting again restores without a second send.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/utils/server/prisma", () => ({
	prisma: {
		event: { findUnique: vi.fn() },
		user: { findUnique: vi.fn(), findMany: vi.fn() },
		eventInvite: {
			findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn(), count: vi.fn(),
		},
	},
}));
vi.mock("@/lib/utils/server/permission", () => ({
	canEditContent: vi.fn(),
	eventAuthority: (event: { id: string }) => ({ ...event, eventId: event.id }),
}));
vi.mock("@/lib/utils/server/activity", () => ({ emitActivity: vi.fn() }));
vi.mock("@/lib/utils/server/log", () => ({ logAction: vi.fn() }));
vi.mock("next/server", () => ({ after: (fn: () => unknown) => { void fn(); } }));
vi.mock("@/lib/utils/server/email/emails", () => ({ sendEventInviteEmails: vi.fn(async () => ({ ok: true })) }));
vi.mock("@/lib/utils/server/url", () => ({ absoluteUrl: (path: string) => `https://x${path}` }));
vi.mock("@/lib/utils/server/rsvp-access", () => ({
	inviteLink: (eventId: string, inviteId: string) => `/events/${eventId}/invite?t=signed-${inviteId}`,
}));
vi.mock("@/lib/utils/server/visibility", () => ({
	lockContentSetting: vi.fn(),
	whereVisibleTo: vi.fn(),
	collectionOf: vi.fn(),
	requireViewableEvent: vi.fn(),
}));

import {
	claimEventEmailInvites,
	inviteToEvent,
	listEventInvites,
	removeEventInvite,
	sendPendingEventInvites,
} from "@/lib/utils/server/event";
import { prisma } from "@/lib/utils/server/prisma";
import { canEditContent } from "@/lib/utils/server/permission";
import { emitActivity } from "@/lib/utils/server/activity";
import { sendEventInviteEmails } from "@/lib/utils/server/email/emails";
import { requireViewableEvent, type ViewerContext } from "@/lib/utils/server/visibility";
import { EMAIL_INVITE_DAILY_CAP } from "@/lib/const/email-invites";

function asViewer(userId: string): ViewerContext & { userId: string } {
	return { userId } as ViewerContext & { userId: string };
}

function hostedEvent(overrides: Record<string, unknown> = {}) {
	return { id: "ev1", userId: "host", asPageId: null, pageId: null, contentVisibility: "INVITE_ONLY", status: "PUBLISHED", cancelledAt: null, ...overrides };
}

/** The row `create` hands back: what the caller wrote, plus an id. */
function echoCreate() {
	vi.mocked(prisma.eventInvite.create).mockImplementation((async (args: { data: Record<string, unknown> }) => ({
		id: "inv-new", claimedUserId: null, ...args.data,
	})) as never);
}

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(requireViewableEvent).mockResolvedValue(hostedEvent() as never);
	vi.mocked(prisma.event.findUnique).mockResolvedValue({ title: "Zine night" } as never);
	vi.mocked(prisma.user.findMany).mockResolvedValue([{ id: "host", handle: "ana", displayName: "Ana", firstName: null, lastName: null }] as never);
	vi.mocked(canEditContent).mockResolvedValue(true);
	vi.mocked(prisma.eventInvite.findFirst).mockResolvedValue(null as never);
	vi.mocked(prisma.eventInvite.findMany).mockResolvedValue([] as never);
	vi.mocked(prisma.eventInvite.count).mockResolvedValue(0);
	vi.mocked(prisma.eventInvite.updateMany).mockResolvedValue({ count: 1 } as never);
	echoCreate();
});

describe("inviteToEvent", () => {
	test("a hidden event is not_found, not forbidden", async () => {
		vi.mocked(requireViewableEvent).mockResolvedValue(null);
		await expect(inviteToEvent(asViewer("anyone"), "ev1", { userId: "sam" })).rejects.toMatchObject({ code: "not_found" });
		expect(canEditContent).not.toHaveBeenCalled();
	});

	test("refuses a viewer who can open the event but cannot edit", async () => {
		vi.mocked(canEditContent).mockResolvedValue(false);
		await expect(inviteToEvent(asViewer("stranger"), "ev1", { userId: "sam" })).rejects.toMatchObject({ code: "forbidden" });
		expect(canEditContent).toHaveBeenCalledWith("stranger", expect.objectContaining({ eventId: "ev1" }));
	});

	test("a cancelled event takes no invites", async () => {
		vi.mocked(requireViewableEvent).mockResolvedValue(hostedEvent({ cancelledAt: new Date() }) as never);
		await expect(inviteToEvent(asViewer("host"), "ev1", { userId: "sam" })).rejects.toThrow("This event was cancelled");
		expect(prisma.eventInvite.create).not.toHaveBeenCalled();
	});

	test("on a published event, a profile invite is stamped sent and rings that person's bell", async () => {
		vi.mocked(prisma.user.findUnique).mockResolvedValue({ id: "sam" } as never);
		await inviteToEvent(asViewer("host"), "ev1", { userId: "sam" });
		expect(prisma.eventInvite.create).toHaveBeenCalledWith(expect.objectContaining({
			data: expect.objectContaining({ eventId: "ev1", userId: "sam", email: null, invitedByUserId: "host", notifiedAt: expect.any(Date) }),
		}));
		expect(emitActivity).toHaveBeenCalledWith(
			"event.invited",
			{ type: "USER", id: "host" },
			{ type: "USER", id: "sam" },
			{ type: "EVENT", id: "ev1" },
			{ authorUserId: "host" },
		);
		expect(sendEventInviteEmails).not.toHaveBeenCalled();
	});

	test("an address that belongs to an account stays an email row, claimed for it: email with the signed link, and a bell", async () => {
		vi.mocked(prisma.user.findUnique).mockResolvedValue({ id: "sam" } as never);
		await inviteToEvent(asViewer("host"), "ev1", { email: "Sam@Example.com" });
		expect(prisma.eventInvite.create).toHaveBeenCalledWith(expect.objectContaining({
			data: expect.objectContaining({ userId: null, email: "sam@example.com", claimedUserId: "sam" }),
		}));
		expect(sendEventInviteEmails).toHaveBeenCalledWith([expect.objectContaining({
			to: "sam@example.com",
			url: "https://x/events/ev1/invite?t=signed-inv-new",
		})]);
		expect(emitActivity).toHaveBeenCalledWith("event.invited", { type: "USER", id: "host" }, { type: "USER", id: "sam" }, expect.anything(), { authorUserId: "host" });
	});

	test("an unknown address gets an email with its signed link, and no bell", async () => {
		vi.mocked(prisma.user.findUnique).mockResolvedValue(null as never);
		await inviteToEvent(asViewer("host"), "ev1", { email: "guest@example.com" });
		expect(prisma.eventInvite.create).toHaveBeenCalledWith(expect.objectContaining({
			data: expect.objectContaining({ userId: null, email: "guest@example.com", claimedUserId: null }),
		}));
		expect(sendEventInviteEmails).toHaveBeenCalledWith([expect.objectContaining({
			to: "guest@example.com",
			inviterName: "Ana",
			eventTitle: "Zine night",
			url: "https://x/events/ev1/invite?t=signed-inv-new",
		})]);
		expect(emitActivity).not.toHaveBeenCalled();
	});

	test("on a draft nothing is sent: the invite waits for publish", async () => {
		vi.mocked(requireViewableEvent).mockResolvedValue(hostedEvent({ status: "DRAFT" }) as never);
		vi.mocked(prisma.user.findUnique).mockResolvedValue(null as never);
		await inviteToEvent(asViewer("host"), "ev1", { email: "guest@example.com" });
		expect(prisma.eventInvite.create).toHaveBeenCalledWith(expect.objectContaining({
			data: expect.objectContaining({ email: "guest@example.com", notifiedAt: null }),
		}));
		expect(sendEventInviteEmails).not.toHaveBeenCalled();
		expect(emitActivity).not.toHaveBeenCalled();
	});

	test("an email row is matched by its address only, so the reply never ties an address to an account", async () => {
		vi.mocked(prisma.user.findUnique).mockResolvedValue({ id: "sam" } as never);
		vi.mocked(prisma.eventInvite.findFirst).mockResolvedValue({ id: "inv-1", cancelledAt: null, notifiedAt: new Date() } as never);
		await expect(inviteToEvent(asViewer("host"), "ev1", { email: "sam@example.com" })).rejects.toThrow("That person is already invited");
		expect(prisma.eventInvite.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { eventId: "ev1", email: "sam@example.com" } }));
		expect(prisma.eventInvite.create).not.toHaveBeenCalled();
	});

	test("inviting a removed address again restores it and sends nothing a second time", async () => {
		vi.mocked(prisma.user.findUnique).mockResolvedValue(null as never);
		vi.mocked(prisma.eventInvite.findFirst).mockResolvedValue({
			id: "inv-1", userId: null, email: "guest@example.com", claimedUserId: null, invitedByUserId: "host",
			cancelledAt: new Date(), notifiedAt: new Date(),
		} as never);
		await inviteToEvent(asViewer("host"), "ev1", { email: "guest@example.com" });
		expect(prisma.eventInvite.update).toHaveBeenCalledWith({ where: { id: "inv-1" }, data: { cancelledAt: null } });
		expect(prisma.eventInvite.create).not.toHaveBeenCalled();
		expect(prisma.eventInvite.count).not.toHaveBeenCalled();
		expect(sendEventInviteEmails).not.toHaveBeenCalled();
	});

	test("restoring an invite removed before it was ever sent sends it, once, on a published event", async () => {
		vi.mocked(prisma.user.findUnique).mockResolvedValue(null as never);
		vi.mocked(prisma.eventInvite.findFirst).mockResolvedValue({
			id: "inv-1", userId: null, email: "guest@example.com", claimedUserId: null, invitedByUserId: "host",
			cancelledAt: new Date(), notifiedAt: null,
		} as never);
		await inviteToEvent(asViewer("host"), "ev1", { email: "guest@example.com" });
		expect(prisma.eventInvite.updateMany).toHaveBeenCalledWith({
			where: { id: "inv-1", cancelledAt: null, notifiedAt: null },
			data: { notifiedAt: expect.any(Date) },
		});
		expect(sendEventInviteEmails).toHaveBeenCalledWith([expect.objectContaining({ to: "guest@example.com" })]);
	});

	test("the daily cap counts every email row, removed ones too, and refuses past it", async () => {
		vi.mocked(prisma.user.findUnique).mockResolvedValue(null as never);
		vi.mocked(prisma.eventInvite.count).mockResolvedValue(EMAIL_INVITE_DAILY_CAP);
		await expect(inviteToEvent(asViewer("host"), "ev1", { email: "guest@example.com" })).rejects.toThrow(
			`You can send up to ${EMAIL_INVITE_DAILY_CAP} email invites a day.`,
		);
		const where = vi.mocked(prisma.eventInvite.count).mock.calls[0][0]!.where!;
		expect(where).toMatchObject({ invitedByUserId: "host", email: { not: null } });
		expect(where).not.toHaveProperty("cancelledAt");
		expect(prisma.eventInvite.create).not.toHaveBeenCalled();
	});
});

describe("removeEventInvite", () => {
	test("cancels the live invite instead of deleting it", async () => {
		await removeEventInvite(asViewer("host"), "ev1", "inv-1");
		expect(prisma.eventInvite.updateMany).toHaveBeenCalledWith({
			where: { id: "inv-1", eventId: "ev1", cancelledAt: null },
			data: { cancelledAt: expect.any(Date) },
		});
	});

	test("an invite that isn't live → not_found", async () => {
		vi.mocked(prisma.eventInvite.updateMany).mockResolvedValue({ count: 0 } as never);
		await expect(removeEventInvite(asViewer("host"), "ev1", "inv-1")).rejects.toMatchObject({ code: "not_found" });
	});
});

describe("listEventInvites", () => {
	test("lists live invites only, and never selects the account an address belongs to", async () => {
		await listEventInvites("ev1");
		const args = vi.mocked(prisma.eventInvite.findMany).mock.calls[0][0]!;
		expect(args.where).toEqual({ eventId: "ev1", cancelledAt: null });
		expect(JSON.stringify(args.select)).not.toContain("claimedUser");
	});
});

describe("sendPendingEventInvites", () => {
	test("sends only the rows this call stamped, so publishing twice never sends one twice", async () => {
		vi.mocked(prisma.eventInvite.findMany).mockImplementation((async (args: { where: { userId?: unknown } }) => {
			if (args.where.userId) return [];
			return [
				{ id: "inv-a", userId: null, email: "a@example.com", claimedUserId: null, invitedByUserId: "host" },
				{ id: "inv-b", userId: null, email: "b@example.com", claimedUserId: null, invitedByUserId: "host" },
			];
		}) as never);
		vi.mocked(prisma.eventInvite.updateMany)
			.mockResolvedValueOnce({ count: 1 } as never)
			.mockResolvedValueOnce({ count: 0 } as never);

		await sendPendingEventInvites("ev1");

		expect(prisma.eventInvite.findMany).toHaveBeenCalledWith(expect.objectContaining({
			where: { eventId: "ev1", cancelledAt: null, notifiedAt: null },
		}));
		expect(sendEventInviteEmails).toHaveBeenCalledWith([expect.objectContaining({ to: "a@example.com" })]);
	});

	test("an account invited by profile and at its address gets one bell", async () => {
		vi.mocked(prisma.eventInvite.findMany).mockImplementation((async (args: { where: { userId?: unknown } }) => {
			if (args.where.userId) return [{ userId: "sam" }];
			return [
				{ id: "inv-p", userId: "sam", email: null, claimedUserId: null, invitedByUserId: "host" },
				{ id: "inv-e", userId: null, email: "sam@example.com", claimedUserId: "sam", invitedByUserId: "host" },
			];
		}) as never);

		await sendPendingEventInvites("ev1");

		expect(vi.mocked(emitActivity).mock.calls.filter((call) => (call[2] as { id: string }).id === "sam")).toHaveLength(1);
		expect(sendEventInviteEmails).toHaveBeenCalledWith([expect.objectContaining({ to: "sam@example.com" })]);
	});
});

describe("claimEventEmailInvites", () => {
	test("a new account claims the live, unclaimed invites to its address", async () => {
		await claimEventEmailInvites("u-new", "New@Example.com");
		expect(prisma.eventInvite.updateMany).toHaveBeenCalledWith({
			where: { email: "new@example.com", claimedUserId: null, cancelledAt: null },
			data: { claimedUserId: "u-new" },
		});
	});
});
