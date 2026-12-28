/**
 * Moving a draft event copies placement onto its updates. Visibility changes only when the page does.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";

const tx = {
	$executeRaw: vi.fn().mockResolvedValue(0),
	event: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
	post: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
	page: {
		findUnique: vi.fn(async (args: { where: { id: string } }) => ({
			profileVisibility: "PUBLIC",
			contentVisibility: args.where.id === "page-B" ? "FOLLOWERS_ONLY" : "LISTED",
		})),
	},
};

vi.mock("@/lib/utils/server/prisma", () => ({
	prisma: {
		$transaction: vi.fn(async (cb: (t: typeof tx) => unknown) => cb(tx)),
		event: { findFirst: vi.fn(), count: vi.fn().mockResolvedValue(0) },
		post: { count: vi.fn() },
		page: { findUnique: vi.fn() },
		user: { findUnique: vi.fn().mockResolvedValue({ contentVisibility: "LISTED" }) },
	},
}));
vi.mock("@/lib/utils/server/permission", async (importOriginal) => ({
	contentAuthority: (await importOriginal<typeof import("@/lib/utils/server/permission")>()).contentAuthority,
	eventAuthority: (await importOriginal<typeof import("@/lib/utils/server/permission")>()).eventAuthority,
	canPostAsPage: vi.fn().mockResolvedValue(true),
	getUserPermission: vi.fn().mockResolvedValue("ADMIN"),
	canEditContent: vi.fn().mockResolvedValue(true),
	canPlaceContent: vi.fn().mockResolvedValue(true),
	canModerateContent: vi.fn(),
	grantPermission: vi.fn(),
	revokePermission: vi.fn(),
}));
vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));
vi.mock("@/lib/utils/server/storage", () => ({ removeStoragePaths: vi.fn() }));

import { updateEvent } from "@/lib/utils/server/event";
import { prisma } from "@/lib/utils/server/prisma";
import { canEditContent } from "@/lib/utils/server/permission";

const patch = (data: unknown) => updateEvent({
  userId: "u1", actingPageId: null, ownUserIds: ["u1"], memberPageIds: [], canPostAsPageIds: [], hostedEventIds: [],
}, "ev1", data);

const updatesWhere = { eventId: { in: ["ev1"] } };
const repliesToUpdatesWhere = { parentPost: { eventId: { in: ["ev1"] } } };

beforeEach(() => {
	vi.clearAllMocks();
	tx.event.updateMany.mockResolvedValue({ count: 1 });
	tx.post.updateMany.mockResolvedValue({ count: 1 });
	vi.mocked(prisma.event.findFirst).mockResolvedValue({
		id: "ev1", userId: "u1", pageId: "page-A", asPageId: "page-A", showOnAuthorProfile: false,
		status: "DRAFT", contentVisibility: "LISTED", pinnedAt: null,
		title: "Show", content: "Come", tags: [], topics: [],
		eventDateTime: new Date("2026-06-01T18:00:00Z"), eventTimezone: "America/Los_Angeles",
		location: "Portland", latitude: null, longitude: null,
	} as never);
	vi.mocked(prisma.page.findUnique).mockImplementation((async (args: { where: { id: string }; select?: { contentVisibility?: boolean; allowMemberPosts?: boolean } }) => {
		if (args.select?.allowMemberPosts) return { allowMemberPosts: true };
		return { contentVisibility: args.where.id === "page-B" ? "FOLLOWERS_ONLY" : "LISTED" };
	}) as never);
});

describe("updateEvent — placement cascade to updates", () => {
	test("moving a draft event copies where it lives and the new visibility onto its updates, never the voice", async () => {
		await patch({ asPageId: "page-B" });
		// Updates speak as their author (§5.5): asPageId and showOnAuthorProfile are never copied.
		const data = { pageId: "page-B", contentVisibility: "FOLLOWERS_ONLY" };
		expect(tx.post.updateMany).toHaveBeenCalledWith({ where: updatesWhere, data });
		expect(tx.post.updateMany).toHaveBeenCalledWith({ where: repliesToUpdatesWhere, data });
		// The edit gate is asked about this event, before and after, so its hosts pass (§5.4).
		expect(canEditContent).toHaveBeenCalledWith("u1", expect.objectContaining({ eventId: "ev1", pageId: "page-A" }));
		expect(canEditContent).toHaveBeenCalledWith("u1", expect.objectContaining({ eventId: "ev1", pageId: "page-B" }));
	});

	test("switching only the voice on the same page leaves the updates alone", async () => {
		await patch({ asPageId: null, pageId: "page-A" });
		expect(tx.event.updateMany).toHaveBeenCalled();
		expect(tx.post.updateMany).not.toHaveBeenCalled();
	});

	test("an edit that doesn't touch placement leaves the updates alone", async () => {
		await patch({ title: "New title" });
		expect(tx.event.updateMany).toHaveBeenCalled();
		expect(tx.post.updateMany).not.toHaveBeenCalled();
	});
});
