import { describe, test, expect, vi, beforeEach } from "vitest";

const tx = {
	$queryRaw: vi.fn(),
	page: { findMany: vi.fn(), updateMany: vi.fn() },
	post: { findMany: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
	event: { findMany: vi.fn(), updateMany: vi.fn() },
	message: { updateMany: vi.fn() },
	comment: { updateMany: vi.fn() },
	rsvp: { findMany: vi.fn(), update: vi.fn(), groupBy: vi.fn() },
	rsvpGuest: { updateMany: vi.fn() },
	image: { findMany: vi.fn() },
	conversationParticipant: { findMany: vi.fn() },
	emailOutbox: { deleteMany: vi.fn() },
	user: { delete: vi.fn(), findUnique: vi.fn() },
};

vi.mock("@/lib/utils/server/prisma", () => ({
	prisma: {
		$transaction: vi.fn(async (fn: (client: typeof tx) => Promise<string[]>) => fn(tx)),
	},
}));
vi.mock("@/lib/utils/server/permission", () => ({
	getSoleAdminPages: vi.fn(),
	getSuccessorAdminIds: vi.fn(),
	lockAdminChanges: vi.fn(),
}));
vi.mock("@/lib/utils/server/event", () => ({
	eventSuccessor: vi.fn(async () => null),
	eventsNeedingCancel: vi.fn(async () => []),
	passPersonalEventTo: vi.fn(),
}));
vi.mock("@/lib/utils/server/page", () => ({
	deletePage: vi.fn(),
	deleteConversationsIfEmpty: vi.fn(),
}));
vi.mock("@/lib/utils/server/image-attachment", () => ({
	collectOrphanedImages: vi.fn(async () => []),
	detachAllForTargets: vi.fn(async () => []),
}));

import { AccountDeleteConflict, deleteAccount, SetupAlreadyFinished } from "@/lib/utils/server/user";
import { getSoleAdminPages, getSuccessorAdminIds, lockAdminChanges } from "@/lib/utils/server/permission";
import { deletePage } from "@/lib/utils/server/page";
import { eventSuccessor, eventsNeedingCancel, passPersonalEventTo } from "@/lib/utils/server/event";
import { detachAllForTargets } from "@/lib/utils/server/image-attachment";

function emptyReads() {
	tx.page.findMany.mockResolvedValue([]);
	tx.post.findMany.mockResolvedValue([]);
	tx.event.findMany.mockResolvedValue([]);
	tx.rsvp.findMany.mockResolvedValue([]);
	tx.image.findMany.mockResolvedValue([]);
	tx.conversationParticipant.findMany.mockResolvedValue([]);
	vi.mocked(getSuccessorAdminIds).mockResolvedValue(new Map());
	vi.mocked(eventSuccessor).mockResolvedValue(null);
	vi.mocked(eventsNeedingCancel).mockResolvedValue([]);
}

beforeEach(() => {
	vi.clearAllMocks();
	emptyReads();
});

describe("deleteAccount decisions", () => {
	test("a stale sole-admin list throws and does not delete a page", async () => {
		vi.mocked(getSoleAdminPages)
			.mockResolvedValueOnce([{ id: "p1", name: "One", handle: "one" }])
			.mockResolvedValueOnce([
				{ id: "p1", name: "One", handle: "one" },
				{ id: "p2", name: "Two", handle: "two" },
			]);

		await expect(deleteAccount("u1", ["p1"])).rejects.toBeInstanceOf(AccountDeleteConflict);
		expect(deletePage).not.toHaveBeenCalled();
		expect(tx.user.delete).not.toHaveBeenCalled();
	});

	test("a created page with no successor throws and is not deleted", async () => {
		vi.mocked(getSoleAdminPages).mockResolvedValue([]);
		tx.page.findMany.mockResolvedValueOnce([{ id: "p1" }]);

		await expect(deleteAccount("u1", [])).rejects.toBeInstanceOf(AccountDeleteConflict);
		expect(deletePage).not.toHaveBeenCalled();
		expect(tx.user.delete).not.toHaveBeenCalled();
	});

	test("onlyIfUnfinished refuses a finished account after the row lock and does not delete", async () => {
		tx.user.findUnique.mockResolvedValue({ setupCompletedAt: new Date() });

		await expect(deleteAccount("u1", [], { onlyIfUnfinished: true })).rejects.toBeInstanceOf(SetupAlreadyFinished);
		expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.user.findUnique.mock.invocationCallOrder[0]);
		expect(tx.user.delete).not.toHaveBeenCalled();
	});

	test("onlyIfUnfinished deletes when setup is still open", async () => {
		vi.mocked(getSoleAdminPages).mockResolvedValue([]);
		tx.user.findUnique.mockResolvedValue({ setupCompletedAt: null });

		await expect(deleteAccount("u1", [], { onlyIfUnfinished: true })).resolves.toEqual([]);
		expect(tx.user.delete).toHaveBeenCalledWith({ where: { id: "u1" } });
	});

	test("without the flag a finished account still deletes", async () => {
		vi.mocked(getSoleAdminPages).mockResolvedValue([]);
		tx.user.findUnique.mockResolvedValue({ setupCompletedAt: new Date() });

		await expect(deleteAccount("u1", [])).resolves.toEqual([]);
		expect(tx.user.findUnique).not.toHaveBeenCalled();
		expect(tx.user.delete).toHaveBeenCalledWith({ where: { id: "u1" } });
	});

	test("a page the user only spoke as, with no successor, is left in place", async () => {
		vi.mocked(getSoleAdminPages).mockResolvedValue([]);
		tx.post.findMany.mockResolvedValueOnce([{ asPageId: "p-voice" }]);

		await expect(deleteAccount("u1", [])).resolves.toEqual([]);
		expect(deletePage).not.toHaveBeenCalled();
		expect(tx.page.updateMany).not.toHaveBeenCalled();
		expect(tx.user.delete).toHaveBeenCalledWith({ where: { id: "u1" } });
	});

	test("a personal event with a host who may take it is passed on, under its lock", async () => {
		vi.mocked(getSoleAdminPages).mockResolvedValue([]);
		personalEvents([{ id: "ev1", pageId: "p1" }]);
		vi.mocked(eventSuccessor).mockImplementation(async (event, leaving) =>
			event.id === "ev1" && event.pageId === "p1" && leaving === "u1" ? "u2" : null);

		await expect(deleteAccount("u1", [])).resolves.toEqual([]);
		expect(lockAdminChanges).toHaveBeenCalledWith("ev1", "EVENT", tx);
		expect(passPersonalEventTo).toHaveBeenCalledWith("ev1", "u2", tx);
		expect(eventsNeedingCancel).toHaveBeenCalledWith([], tx);
		expect(tx.user.delete).toHaveBeenCalled();
	});

	test("a personal event nobody can take, with people coming, refuses the delete", async () => {
		vi.mocked(getSoleAdminPages).mockResolvedValue([]);
		personalEvents([{ id: "ev1", pageId: null }]);
		vi.mocked(eventsNeedingCancel).mockImplementation(async (ids) => ids.filter((id) => id === "ev1"));

		await expect(deleteAccount("u1", [])).rejects.toThrow("Cancel it or add a host first.");
		expect(passPersonalEventTo).not.toHaveBeenCalled();
		expect(tx.user.delete).not.toHaveBeenCalled();
	});

	test("their event updates become tombstones without photos; their other posts are deleted before the user row", async () => {
		vi.mocked(getSoleAdminPages).mockResolvedValue([]);
		tx.post.findMany.mockImplementation(async (args: { where: Record<string, unknown> }) => {
			if ("eventId" in args.where) return [{ id: "update-1" }];
			if ("asPageId" in args.where) return [];
			return [{ id: "post-1" }];
		});

		await expect(deleteAccount("u1", [])).resolves.toEqual([]);
		expect(tx.post.updateMany).toHaveBeenCalledWith({
			where: { id: { in: ["update-1"] } },
			data: { content: "", title: null, tags: [], deletedAs: "USER", userId: null },
		});
		expect(detachAllForTargets).toHaveBeenCalledWith(
			expect.arrayContaining([
				{ type: "POST", targetId: "post-1" },
				{ type: "POST", targetId: "update-1" },
			]),
			tx,
		);
		expect(tx.post.deleteMany).toHaveBeenCalledWith({ where: { userId: "u1" } });
		expect(tx.post.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(tx.user.delete.mock.invocationCallOrder[0]);
	});
});

/** The user's personal events (the `asPageId: null` read); every other event read is empty. */
function personalEvents(rows: { id: string; pageId: string | null }[]) {
	tx.event.findMany.mockImplementation(async (args: { where: { asPageId?: unknown } }) =>
		args.where.asPageId === null ? rows : []);
}
