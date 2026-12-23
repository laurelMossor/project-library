/**
 * Host grant/revoke: viewable first (404), then edit (403). The last personal host cannot leave.
 * Posted-as USER leaving hands the event to a remaining host.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";
import type { ViewerContext } from "@/lib/utils/server/visibility";

const tx = {
	$executeRaw: vi.fn(),
	event: { findUnique: vi.fn(), update: vi.fn() },
	post: { updateMany: vi.fn() },
	permission: { findMany: vi.fn(), count: vi.fn(), findFirst: vi.fn() },
};

vi.mock("@/lib/utils/server/prisma", () => ({
	prisma: {
		event: { findUnique: vi.fn() },
		user: { findUnique: vi.fn() },
		permission: { findUnique: vi.fn() },
		$transaction: vi.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)),
	},
}));
vi.mock("@/lib/utils/server/permission", () => ({
	canEditContent: vi.fn(),
	contentAuthority: (row: unknown) => row,
	grantPermission: vi.fn(),
	revokePermission: vi.fn(),
	lockAdminChanges: vi.fn(),
	wouldRemoveLastAdmin: vi.fn(),
	getSuccessorAdminIds: vi.fn(),
	getResourcePermissions: vi.fn(),
}));
vi.mock("@/lib/utils/server/activity", () => ({ emitActivity: vi.fn() }));
vi.mock("@/lib/utils/server/log", () => ({ logAction: vi.fn() }));
vi.mock("@/lib/utils/server/visibility", () => ({
	lockContentSetting: vi.fn(),
	requireViewableEvent: vi.fn(),
}));

import { addEventHost, passPersonalEventTo, removeEventHost } from "@/lib/utils/server/event";
import { prisma } from "@/lib/utils/server/prisma";
import {
	canEditContent,
	grantPermission,
	getSuccessorAdminIds,
	wouldRemoveLastAdmin,
} from "@/lib/utils/server/permission";
import { emitActivity } from "@/lib/utils/server/activity";
import { lockContentSetting, requireViewableEvent } from "@/lib/utils/server/visibility";

function asViewer(userId: string): ViewerContext & { userId: string } {
	return { userId } as ViewerContext & { userId: string };
}

const ACCESS = {
	id: "ev1",
	userId: "host",
	asPageId: null,
	pageId: null,
	contentVisibility: "LISTED",
};

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(requireViewableEvent).mockResolvedValue(ACCESS as never);
	vi.mocked(canEditContent).mockResolvedValue(true);
	tx.event.findUnique.mockResolvedValue({
		userId: "host", asPageId: null, pageId: null, contentVisibility: "LISTED",
	});
	tx.event.update.mockResolvedValue({});
	tx.post.updateMany.mockResolvedValue({ count: 0 });
});

describe("addEventHost", () => {
	test("a hidden event is not_found, not forbidden", async () => {
		vi.mocked(requireViewableEvent).mockResolvedValue(null);
		await expect(addEventHost(asViewer("anyone"), "ev1", "sam")).rejects.toMatchObject({ code: "not_found" });
		expect(canEditContent).not.toHaveBeenCalled();
		expect(grantPermission).not.toHaveBeenCalled();
	});

	test("refuses a viewer who can open the event but cannot edit", async () => {
		vi.mocked(canEditContent).mockResolvedValue(false);
		await expect(addEventHost(asViewer("stranger"), "ev1", "sam")).rejects.toMatchObject({ code: "forbidden" });
		expect(grantPermission).not.toHaveBeenCalled();
	});

	test("grants ADMIN and notifies the new host", async () => {
		vi.mocked(prisma.user.findUnique).mockResolvedValue({ id: "sam" } as never);
		vi.mocked(prisma.permission.findUnique).mockResolvedValue(null as never);

		await addEventHost(asViewer("host"), "ev1", "sam");

		expect(grantPermission).toHaveBeenCalledWith("sam", "ev1", "EVENT", "ADMIN");
		expect(emitActivity).toHaveBeenCalledWith(
			"event.host_added",
			{ type: "USER", id: "host" },
			{ type: "USER", id: "sam" },
			{ type: "EVENT", id: "ev1" },
		);
	});

	test("refuses a person who already hosts", async () => {
		vi.mocked(prisma.user.findUnique).mockResolvedValue({ id: "sam" } as never);
		vi.mocked(prisma.permission.findUnique).mockResolvedValue({ id: "p1" } as never);
		await expect(addEventHost(asViewer("host"), "ev1", "sam")).rejects.toThrow("already hosts");
		expect(grantPermission).not.toHaveBeenCalled();
	});
});

describe("removeEventHost", () => {
	test("the last personal host cannot leave", async () => {
		vi.mocked(wouldRemoveLastAdmin).mockResolvedValue(true);
		await expect(removeEventHost(asViewer("host"), "ev1", "host")).rejects.toThrow("last host");
	});

	test("the posted-as host leaving hands the event to a remaining host", async () => {
		vi.mocked(wouldRemoveLastAdmin).mockResolvedValue(false);
		vi.mocked(getSuccessorAdminIds).mockResolvedValue(new Map([["ev1", "sam"]]));
		vi.mocked(lockContentSetting).mockResolvedValue({ contentVisibility: "FOLLOWERS_ONLY" } as never);

		await removeEventHost(asViewer("host"), "ev1", "host");

		expect(tx.event.update).toHaveBeenCalledWith({
			where: { id: "ev1" },
			data: { userId: "sam", contentVisibility: "LISTED" },
		});
		expect(tx.post.updateMany).toHaveBeenCalledWith({
			where: { eventId: "ev1" },
			data: { userId: "sam", contentVisibility: "LISTED" },
		});
	});
});

describe("passPersonalEventTo", () => {
	test("moves a personal event onto the successor", async () => {
		vi.mocked(lockContentSetting).mockResolvedValue({ contentVisibility: "FOLLOWERS_ONLY" } as never);

		await passPersonalEventTo("ev1", "sam", tx as never);

		expect(tx.event.update).toHaveBeenCalledWith({
			where: { id: "ev1" },
			data: { userId: "sam", contentVisibility: "LISTED" },
		});
		expect(tx.post.updateMany).toHaveBeenCalledWith({
			where: { eventId: "ev1" },
			data: { userId: "sam", contentVisibility: "LISTED" },
		});
	});

	test("narrows a member-posted event to the successor's setting", async () => {
		tx.event.findUnique.mockResolvedValue({
			userId: "host", asPageId: null, pageId: "page1", contentVisibility: "LISTED",
		});
		vi.mocked(lockContentSetting).mockResolvedValue({ contentVisibility: "FOLLOWERS_ONLY" } as never);

		await passPersonalEventTo("ev1", "sam", tx as never);

		expect(tx.event.update).toHaveBeenCalledWith({
			where: { id: "ev1" },
			data: { userId: "sam", contentVisibility: "FOLLOWERS_ONLY" },
		});
	});

	test("leaves a page-posted event on the page", async () => {
		tx.event.findUnique.mockResolvedValue({
			userId: "host", asPageId: "page1", pageId: "page1", contentVisibility: "LISTED",
		});

		await passPersonalEventTo("ev1", "sam", tx as never);

		expect(tx.event.update).not.toHaveBeenCalled();
	});
});
