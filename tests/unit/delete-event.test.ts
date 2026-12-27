import { describe, test, expect, vi, beforeEach } from "vitest";
import { AttachmentTarget } from "@prisma/client";

const tx = {
	$queryRaw: vi.fn(),
	$executeRaw: vi.fn(),
	post: { findMany: vi.fn() },
	event: { delete: vi.fn(), findMany: vi.fn() },
	rsvp: { groupBy: vi.fn() },
};

vi.mock("@/lib/utils/server/prisma", () => ({
	prisma: {
		$transaction: vi.fn(async (fn: (client: typeof tx) => Promise<string[]>) => fn(tx)),
	},
}));
vi.mock("@/lib/utils/server/image-attachment", () => ({
	detachAllForTargets: vi.fn(),
	getImagesForTarget: vi.fn(),
	getImagesForTargetsBatch: vi.fn(),
}));
vi.mock("@/lib/utils/server/storage", () => ({ removeStoragePaths: vi.fn() }));
vi.mock("@/lib/utils/server/visibility", () => ({
	authorProfilePlacementWhere: vi.fn(),
	collectionVisibilityWhere: vi.fn(),
	draftsOnPageWhere: vi.fn(),
}));
vi.mock("@/lib/utils/server/permission", () => ({
	revokeAllForResource: vi.fn(),
	contentAuthority: (row: unknown) => row,
}));

import { deleteEvent } from "@/lib/utils/server/event";
import { detachAllForTargets } from "@/lib/utils/server/image-attachment";
import { removeStoragePaths } from "@/lib/utils/server/storage";

beforeEach(() => {
	vi.clearAllMocks();
	tx.post.findMany.mockResolvedValue([{ id: "update-1" }]);
	tx.event.findMany.mockResolvedValue([{ id: "event-1", status: "DRAFT", cancelledAt: null, eventDateTime: new Date(), eventEndDateTime: null }]);
	tx.rsvp.groupBy.mockResolvedValue([]);
	tx.event.delete.mockResolvedValue({});
	vi.mocked(detachAllForTargets).mockResolvedValue(["uploads/update.jpg"]);
});

describe("deleteEvent", () => {
	test("detaches the event and its update posts, and leaves blob removal to the caller", async () => {
		const paths = await deleteEvent("event-1");

		expect(paths).toEqual(["uploads/update.jpg"]);
		expect(detachAllForTargets).toHaveBeenCalledWith(
			[
				{ type: AttachmentTarget.EVENT, targetId: "event-1" },
				{ type: AttachmentTarget.POST, targetId: "update-1" },
			],
			tx,
		);
		expect(tx.event.delete).toHaveBeenCalledWith({ where: { id: "event-1" } });
		expect(removeStoragePaths).not.toHaveBeenCalled();
	});

	test("a published, upcoming event with people coming is refused, nothing deleted", async () => {
		tx.event.findMany.mockResolvedValue([{
			id: "event-1", status: "PUBLISHED", cancelledAt: null,
			eventDateTime: new Date(Date.now() + 86_400_000), eventEndDateTime: null,
		}]);
		tx.rsvp.groupBy.mockResolvedValue([{ eventId: "event-1", _count: { _all: 2 } }]);

		await expect(deleteEvent("event-1")).rejects.toThrow("Cancel the event");
		expect(tx.rsvp.groupBy).toHaveBeenCalledWith(expect.objectContaining({
			where: expect.objectContaining({ eventId: { in: ["event-1"] } }),
		}));
		expect(tx.event.delete).not.toHaveBeenCalled();
	});
});
