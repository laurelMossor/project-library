/**
 * EVENT-target fan-out: hosts (with and without a page), attendees by status,
 * view gating, and the actor left out.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";
import { NotificationObject, NotificationType } from "@prisma/client";

vi.mock("@/lib/utils/server/prisma", () => ({
	prisma: {
		event: { findUnique: vi.fn() },
		rsvp: { findMany: vi.fn() },
		permission: { findMany: vi.fn() },
	},
}));
vi.mock("@/lib/utils/server/permission", () => ({
	getResourcePermissions: vi.fn(),
}));
vi.mock("@/lib/utils/server/visibility", () => ({
	recipientsWhoCanOpen: vi.fn(async () => new Set(["alice:", "sam:"])),
	viewerKey: (userId: string, contextPageId: string | null) => `${userId}:${contextPageId ?? ""}`,
}));
vi.mock("@/lib/utils/server/notification", () => ({ createNotifications: vi.fn() }));
vi.mock("@/lib/utils/server/email-outbox", () => ({ enqueueEmails: vi.fn() }));
vi.mock("@/lib/utils/server/log", () => ({ logAction: vi.fn() }));

import { resolveActivityRecipients } from "@/lib/utils/server/activity";
import { prisma } from "@/lib/utils/server/prisma";
import { getResourcePermissions } from "@/lib/utils/server/permission";
import { recipientsWhoCanOpen } from "@/lib/utils/server/visibility";

beforeEach(() => {
	vi.clearAllMocks();
});

describe("resolveActivityRecipients EVENT target", () => {
	test("HOSTS on a personal event come from EVENT ADMIN rows", async () => {
		vi.mocked(prisma.event.findUnique).mockResolvedValue({ userId: "host", asPageId: null } as never);
		vi.mocked(getResourcePermissions).mockResolvedValue([{ userId: "host", role: "ADMIN" }] as never);

		const rows = await resolveActivityRecipients(
			NotificationType.RSVP,
			{ type: "EVENT", id: "ev1" },
			{ type: "ANON", label: "Guest" },
			{ type: NotificationObject.EVENT, id: "ev1" },
		);
		expect(rows).toEqual([expect.objectContaining({ recipientUserId: "host", contextPageId: null })]);
	});

	test("HOSTS posted as a page: page managers, and a person in both gets only the page bell", async () => {
		vi.mocked(prisma.event.findUnique).mockResolvedValue({ userId: "creator", asPageId: "page1" } as never);
		vi.mocked(getResourcePermissions).mockImplementation(async (_id, type) => {
			if (type === "EVENT") return [{ userId: "host", role: "ADMIN" }] as never;
			return [
				{ userId: "host", role: "ADMIN" },
				{ userId: "editor", role: "EDITOR" },
			] as never;
		});

		const rows = await resolveActivityRecipients(
			NotificationType.RSVP,
			{ type: "EVENT", id: "ev1" },
			{ type: "ANON", label: "Guest" },
			{ type: NotificationObject.EVENT, id: "ev1" },
		);
		expect(rows.map((r) => ({ userId: r.recipientUserId, page: r.contextPageId }))).toEqual([
			{ userId: "host", page: "page1" },
			{ userId: "editor", page: "page1" },
		]);
	});

	test("ATTENDEES are members by status, in their personal bell, actor omitted", async () => {
		vi.mocked(prisma.rsvp.findMany).mockResolvedValue([
			{ userId: "alice" },
			{ userId: "sam" },
			{ userId: "host" },
		] as never);

		const rows = await resolveActivityRecipients(
			NotificationType.EVENT_UPDATE,
			{ type: "EVENT", id: "ev1" },
			{ type: "USER", id: "host" },
			{ type: NotificationObject.EVENT, id: "ev1" },
		);
		expect(prisma.rsvp.findMany).toHaveBeenCalledWith(expect.objectContaining({
			where: expect.objectContaining({ eventId: "ev1", userId: { not: null } }),
		}));
		expect(rows.map((r) => r.recipientUserId).sort()).toEqual(["alice", "sam"]);
		expect(rows.every((r) => r.contextPageId === null)).toBe(true);
	});

	test("view-gated types drop recipients who cannot open the event", async () => {
		vi.mocked(prisma.rsvp.findMany).mockResolvedValue([{ userId: "alice" }, { userId: "sam" }, { userId: "hidden" }] as never);
		vi.mocked(recipientsWhoCanOpen).mockResolvedValue(new Set(["alice:", "sam:"]) as never);

		const rows = await resolveActivityRecipients(
			NotificationType.EVENT_UPDATE,
			{ type: "EVENT", id: "ev1" },
			{ type: "USER", id: "host" },
			{ type: NotificationObject.EVENT, id: "ev1" },
		);
		expect(rows.map((r) => r.recipientUserId).sort()).toEqual(["alice", "sam"]);
		expect(recipientsWhoCanOpen).toHaveBeenCalledWith(
			{ type: "EVENT", id: "ev1" },
			expect.any(Array),
			"notify",
		);
	});
});
