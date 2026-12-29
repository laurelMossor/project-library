/**
 * Host grant/revoke: viewable first (404), then edit (403). The last personal host cannot leave.
 * The owner leaving hands the event to the next host who may post where it lives (§5.6); only
 * the owner changes — the visibility and every update's author stay.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";
import type { ViewerContext } from "@/lib/utils/server/visibility";

const tx = {
	$executeRaw: vi.fn(),
	event: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
	post: { updateMany: vi.fn() },
	page: { findUnique: vi.fn() },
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
vi.mock("@/lib/utils/server/permission", async (importOriginal) => ({
	// The real host read, over the tx stubs below.
	getEventHostUserIds: (await importOriginal<typeof import("@/lib/utils/server/permission")>()).getEventHostUserIds,
	canEditContent: vi.fn(),
	eventAuthority: (event: { id: string }) => ({ ...event, eventId: event.id }),
	getUserPermission: vi.fn(),
	grantPermission: vi.fn(),
	revokePermission: vi.fn(),
	lockAdminChanges: vi.fn(),
	wouldRemoveLastAdmin: vi.fn(),
	getResourcePermissions: vi.fn(),
}));
vi.mock("@/lib/utils/server/activity", () => ({ emitActivity: vi.fn() }));
vi.mock("@/lib/utils/server/log", () => ({ logAction: vi.fn() }));
vi.mock("@/lib/utils/server/visibility", () => ({
	lockContentSetting: vi.fn(),
	requireViewableEvent: vi.fn(),
}));

import { addEventHost, eventSuccessor, listEventHosts, passPersonalEventTo, removeEventHost } from "@/lib/utils/server/event";
import { prisma } from "@/lib/utils/server/prisma";
import {
	canEditContent,
	getResourcePermissions,
	getUserPermission,
	grantPermission,
	lockAdminChanges,
	revokePermission,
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
	tx.event.findUnique.mockResolvedValue({ id: "ev1", userId: "host", asPageId: null, pageId: null });
	tx.event.updateMany.mockResolvedValue({ count: 1 });
	tx.permission.findMany.mockResolvedValue([]);
	tx.page.findUnique.mockResolvedValue(null);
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
		expect(canEditContent).toHaveBeenCalledWith("stranger", expect.objectContaining({ eventId: "ev1" }));
		expect(grantPermission).not.toHaveBeenCalled();
	});

	test("grants HOST and notifies the new host", async () => {
		vi.mocked(prisma.user.findUnique).mockResolvedValue({ id: "sam" } as never);
		vi.mocked(prisma.permission.findUnique).mockResolvedValue(null as never);

		// The notice reads where the event speaks: a personal event names the host who added them.
		vi.mocked(prisma.event.findUnique).mockResolvedValue({ asPageId: null } as never);
		await addEventHost(asViewer("host"), "ev1", "sam");

		expect(grantPermission).toHaveBeenCalledWith("sam", "ev1", "EVENT", "HOST");
		expect(emitActivity).toHaveBeenCalledWith(
			"event.host_added",
			{ type: "USER", id: "host" },
			{ type: "USER", id: "sam" },
			{ type: "EVENT", id: "ev1" },
			{ authorUserId: "host" },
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
		expect(wouldRemoveLastAdmin).toHaveBeenCalledWith("ev1", "host", tx, "EVENT");
		expect(revokePermission).not.toHaveBeenCalled();
	});

	test("the owner leaving hands the event to the longest-standing other host; only the owner changes", async () => {
		vi.mocked(wouldRemoveLastAdmin).mockResolvedValue(false);
		tx.permission.findMany.mockResolvedValue([{ userId: "host" }, { userId: "sam" }, { userId: "kit" }]);

		await removeEventHost(asViewer("host"), "ev1", "host");

		expect(lockAdminChanges).toHaveBeenCalledWith("ev1", "EVENT", tx);
		expect(tx.permission.findMany).toHaveBeenCalledWith(expect.objectContaining({
			where: expect.objectContaining({ resourceId: "ev1", role: "HOST" }),
			orderBy: { createdAt: "asc" },
		}));
		expect(tx.event.updateMany).toHaveBeenCalledWith({ where: { id: "ev1", asPageId: null }, data: { userId: "sam" } });
		expect(tx.post.updateMany).not.toHaveBeenCalled();
		expect(lockContentSetting).not.toHaveBeenCalled();
		expect(revokePermission).toHaveBeenCalledWith("host", "ev1", "EVENT", tx);
	});

	test("a member's page event with no other host who may post there is refused, with the page named", async () => {
		vi.mocked(wouldRemoveLastAdmin).mockResolvedValue(false);
		tx.event.findUnique.mockResolvedValue({ id: "ev1", userId: "host", asPageId: null, pageId: "page1" });
		tx.permission.findMany.mockResolvedValue([{ userId: "outsider" }]);
		tx.page.findUnique.mockImplementation(async (args: { select: { allowMemberPosts?: boolean; name?: boolean } }) =>
			args.select.allowMemberPosts ? { allowMemberPosts: true } : { name: "Tool Library" });
		vi.mocked(getUserPermission).mockResolvedValue(null);

		await expect(removeEventHost(asViewer("host"), "ev1", "host")).rejects.toThrow(
			"No other host can post to Tool Library. Add one who can, or cancel the event.",
		);
		expect(tx.event.updateMany).not.toHaveBeenCalled();
		expect(revokePermission).not.toHaveBeenCalled();
	});

	test("removing a co-host who doesn't own the event moves nothing", async () => {
		vi.mocked(wouldRemoveLastAdmin).mockResolvedValue(false);
		await removeEventHost(asViewer("host"), "ev1", "sam");
		expect(tx.event.updateMany).not.toHaveBeenCalled();
		expect(revokePermission).toHaveBeenCalledWith("sam", "ev1", "EVENT", tx);
	});
});

describe("eventSuccessor", () => {
	test("on someone's own profile, any other host qualifies", async () => {
		tx.permission.findMany.mockResolvedValue([{ userId: "sam" }]);
		expect(await eventSuccessor({ id: "ev1", pageId: null }, "host", tx as never)).toBe("sam");
		expect(getUserPermission).not.toHaveBeenCalled();
	});

	test("on a page, skips a host who can't post there and picks the next who can", async () => {
		tx.permission.findMany.mockResolvedValue([{ userId: "outsider" }, { userId: "member" }]);
		tx.page.findUnique.mockResolvedValue({ allowMemberPosts: true });
		vi.mocked(getUserPermission).mockImplementation(async (userId) => (userId === "member" ? "MEMBER" : null) as never);

		expect(await eventSuccessor({ id: "ev1", pageId: "page1" }, "host", tx as never)).toBe("member");
		expect(getUserPermission).toHaveBeenCalledWith("outsider", "page1", "PAGE", tx);
		expect(getUserPermission).toHaveBeenCalledWith("member", "page1", "PAGE", tx);
	});

	test("a page with member posts off: a plain member doesn't qualify", async () => {
		tx.permission.findMany.mockResolvedValue([{ userId: "member" }]);
		tx.page.findUnique.mockResolvedValue({ allowMemberPosts: false });
		vi.mocked(getUserPermission).mockResolvedValue("MEMBER" as never);
		expect(await eventSuccessor({ id: "ev1", pageId: "page1" }, "host", tx as never)).toBeNull();
	});
});

describe("passPersonalEventTo", () => {
	test("writes only the event's owner: no visibility change, no update rewritten", async () => {
		await passPersonalEventTo("ev1", "sam", tx as never);

		expect(tx.event.updateMany).toHaveBeenCalledWith({ where: { id: "ev1", asPageId: null }, data: { userId: "sam" } });
		expect(tx.post.updateMany).not.toHaveBeenCalled();
		expect(lockContentSetting).not.toHaveBeenCalled();
	});
});

describe("listEventHosts", () => {
	const rows = [
		{ userId: "owner", user: { id: "owner" } },
		{ userId: "sam", user: { id: "sam" } },
	];

	test("posted as the person: their own HOST row isn't listed twice", async () => {
		vi.mocked(prisma.event.findUnique).mockResolvedValue({ userId: "owner", asPageId: null } as never);
		vi.mocked(getResourcePermissions).mockResolvedValue(rows as never);
		expect((await listEventHosts("ev1"))?.hosts.map((h) => h.userId)).toEqual(["sam"]);
	});

	test("posted as a page: every host is listed", async () => {
		vi.mocked(prisma.event.findUnique).mockResolvedValue({ userId: "owner", asPageId: "guild" } as never);
		vi.mocked(getResourcePermissions).mockResolvedValue(rows as never);
		expect((await listEventHosts("ev1"))?.hosts.map((h) => h.userId)).toEqual(["owner", "sam"]);
	});
});
