/**
 * updateEvent (src/lib/utils/server/event.ts) placement cascade: a draft event's updates — and the
 * replies to them — follow its placement, the way a post's replies do (copyPlacementToDescendants,
 * over the descendantPostsWhere sets). The visibility cascade runs only when the page changes.
 * Prisma, visibility, and permission helpers are mocked — no DB needed.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";

const tx = {
	event: { update: vi.fn().mockResolvedValue({ id: "ev1" }) },
	post: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
};

vi.mock("@/lib/utils/server/prisma", () => ({
	prisma: {
		$transaction: vi.fn(async (cb: (t: typeof tx) => unknown) => cb(tx)),
		event: { findUnique: vi.fn(), count: vi.fn().mockResolvedValue(0) },
		post: { count: vi.fn().mockResolvedValue(0) },
		page: { findUnique: vi.fn().mockResolvedValue({ allowMemberPosts: false }) },
	},
}));
vi.mock("@/lib/utils/server/permission", () => ({
	canPostAsPage: vi.fn().mockResolvedValue(true),
	getUserPermission: vi.fn().mockResolvedValue("ADMIN"),
	canEditContent: vi.fn().mockResolvedValue(true),
	canModerateContent: vi.fn(),
}));
vi.mock("@/lib/utils/server/visibility", () => ({
	canViewEvent: vi.fn(),
	isContentOwner: vi.fn(),
	requireViewableEvent: vi.fn(),
	resolveParentVisibility: vi.fn().mockResolvedValue("PRIVATE"),
	syncDescendantVisibility: vi.fn(),
}));
vi.mock("@/lib/utils/server/storage", () => ({ removeStoragePaths: vi.fn() }));

import { updateEvent } from "@/lib/utils/server/event";
import { requireViewableEvent, syncDescendantVisibility } from "@/lib/utils/server/visibility";

const patch = (data: Parameters<typeof updateEvent>[2]) => updateEvent({ userId: "u1", actingPageId: null, memberPageIds: [] }, "ev1", data);

const draftEvent = {
	id: "ev1",
	userId: "u1",
	pageId: "page-A",
	asPageId: "page-A",
	showOnAuthorProfile: false,
	status: "DRAFT",
	contentVisibility: "LISTED",
};

/** The two update sets the placement copy must reach: the event's updates, and replies to them. */
const updatesWhere = { eventId: { in: ["ev1"] } };
const repliesToUpdatesWhere = { parentPost: { eventId: { in: ["ev1"] } } };

beforeEach(() => {
	vi.clearAllMocks();
	tx.event.update.mockResolvedValue({ id: "ev1" });
	tx.post.updateMany.mockResolvedValue({ count: 1 });
	vi.mocked(requireViewableEvent).mockResolvedValue(draftEvent as never);
});

describe("updateEvent — placement cascade to updates", () => {
	test("moving a draft event to another page copies placement onto its updates and their replies, and re-derives visibility", async () => {
		await patch({ asPageId: "page-B" });

		const placement = { pageId: "page-B", asPageId: "page-B", showOnAuthorProfile: false };
		expect(tx.post.updateMany).toHaveBeenCalledWith({ where: updatesWhere, data: placement });
		expect(tx.post.updateMany).toHaveBeenCalledWith({ where: repliesToUpdatesWhere, data: placement });
		expect(syncDescendantVisibility).toHaveBeenCalledWith("EVENT", "ev1", "PRIVATE", tx);
	});

	test("switching the voice on the same page copies placement and does not re-derive visibility", async () => {
		await patch({ asPageId: null, pageId: "page-A" });

		const placement = { pageId: "page-A", asPageId: null, showOnAuthorProfile: false };
		expect(tx.post.updateMany).toHaveBeenCalledWith({ where: updatesWhere, data: placement });
		expect(tx.post.updateMany).toHaveBeenCalledWith({ where: repliesToUpdatesWhere, data: placement });
		expect(syncDescendantVisibility).not.toHaveBeenCalled();
	});

	test("an edit that doesn't touch placement leaves the updates alone", async () => {
		await patch({ title: "New title" });
		expect(tx.event.update).toHaveBeenCalled();
		expect(tx.post.updateMany).not.toHaveBeenCalled();
		expect(syncDescendantVisibility).not.toHaveBeenCalled();
	});
});
