/**
 * Invite-only: hosts invite a profile (bell) or an email (event email). Duplicates are refused.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/utils/server/prisma", () => ({
	prisma: {
		event: { findUnique: vi.fn() },
		user: { findUnique: vi.fn() },
		eventInvite: { findFirst: vi.fn(), create: vi.fn(), deleteMany: vi.fn(), count: vi.fn() },
	},
}));
vi.mock("@/lib/utils/server/permission", () => ({
	canEditContent: vi.fn(),
	contentAuthority: (row: unknown) => row,
}));
vi.mock("@/lib/utils/server/activity", () => ({ emitActivity: vi.fn() }));
vi.mock("@/lib/utils/server/log", () => ({ logAction: vi.fn() }));
vi.mock("next/server", () => ({ after: (fn: () => unknown) => { void fn(); } }));
vi.mock("@/lib/utils/server/email/emails", () => ({ sendEventInviteEmails: vi.fn(async () => ({ ok: true })) }));
vi.mock("@/lib/utils/server/visibility", () => ({
	lockContentSetting: vi.fn(),
	whereVisibleTo: vi.fn(),
	collectionOf: vi.fn(),
	requireViewableEvent: vi.fn(),
}));

import { inviteToEvent } from "@/lib/utils/server/event";
import { prisma } from "@/lib/utils/server/prisma";
import { canEditContent } from "@/lib/utils/server/permission";
import { emitActivity } from "@/lib/utils/server/activity";
import { sendEventInviteEmails } from "@/lib/utils/server/email/emails";
import { requireViewableEvent, type ViewerContext } from "@/lib/utils/server/visibility";

function asViewer(userId: string): ViewerContext & { userId: string } {
	return { userId } as ViewerContext & { userId: string };
}

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(requireViewableEvent).mockResolvedValue({
		id: "ev1", userId: "host", asPageId: null, pageId: null, contentVisibility: "LISTED",
	} as never);
	vi.mocked(prisma.event.findUnique).mockResolvedValue({
		id: "ev1", userId: "host", asPageId: null, pageId: null, title: "Zine night",
		eventDateTime: new Date("2027-01-01T19:00:00Z"), eventEndDateTime: null,
		eventTimezone: "America/Los_Angeles", location: "Portland",
	} as never);
	vi.mocked(canEditContent).mockResolvedValue(true);
	vi.mocked(prisma.eventInvite.findFirst).mockResolvedValue(null as never);
	vi.mocked(prisma.eventInvite.count).mockResolvedValue(0);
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
	});

	test("a profile invite notifies that person", async () => {
		vi.mocked(prisma.user.findUnique).mockResolvedValue({ id: "sam", email: "sam@example.com" } as never);
		await inviteToEvent(asViewer("host"), "ev1", { userId: "sam" });
		expect(prisma.eventInvite.create).toHaveBeenCalledWith(expect.objectContaining({
			data: expect.objectContaining({ eventId: "ev1", userId: "sam", email: null, invitedByUserId: "host" }),
		}));
		expect(emitActivity).toHaveBeenCalledWith(
			"event.invited",
			{ type: "USER", id: "host" },
			{ type: "USER", id: "sam" },
			{ type: "EVENT", id: "ev1" },
		);
		expect(sendEventInviteEmails).not.toHaveBeenCalled();
	});

	test("an email that already has an account becomes a profile invite", async () => {
		vi.mocked(prisma.user.findUnique).mockResolvedValue({ id: "sam" } as never);
		await inviteToEvent(asViewer("host"), "ev1", { email: "sam@example.com" });
		expect(prisma.eventInvite.create).toHaveBeenCalledWith(expect.objectContaining({
			data: expect.objectContaining({ userId: "sam", email: null }),
		}));
		expect(emitActivity).toHaveBeenCalled();
	});

	test("an unknown email gets a letter with the event link", async () => {
		vi.mocked(prisma.user.findUnique)
			.mockResolvedValueOnce(null as never)
			.mockResolvedValueOnce({ handle: "ana", displayName: "Ana", firstName: "Ana", lastName: null } as never);
		await inviteToEvent(asViewer("host"), "ev1", { email: "guest@example.com" });
		expect(prisma.eventInvite.create).toHaveBeenCalledWith(expect.objectContaining({
			data: expect.objectContaining({ userId: null, email: "guest@example.com" }),
		}));
		expect(sendEventInviteEmails).toHaveBeenCalledWith([expect.objectContaining({
			to: "guest@example.com",
			inviterName: "Ana",
			eventTitle: "Zine night",
		})]);
		expect(emitActivity).not.toHaveBeenCalled();
	});
});
