/**
 * switchProfileAction: one request checks the page, optionally re-places a draft, then writes
 * the cookie. It never calls refresh().
 */
import { describe, test, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));
vi.mock("@/lib/utils/server/rate-limit", () => ({ isRateLimited: vi.fn().mockResolvedValue(false) }));
vi.mock("@/lib/utils/server/visibility", () => ({
	viewerContextFor: vi.fn(async (ctx: { userId: string }) => ({ userId: ctx.userId, actingPageId: null, memberPageIds: [] })),
	actingViewer: vi.fn(async (userId: string, pageId: string) => ({ userId, actingPageId: pageId, memberPageIds: [pageId] })),
}));
vi.mock("@/lib/utils/server/post", () => ({ updatePost: vi.fn() }));
vi.mock("@/lib/utils/server/event", () => ({ updateEvent: vi.fn() }));
vi.mock("@/lib/utils/server/prisma", () => ({
	prisma: {
		post: { findUnique: vi.fn() },
		event: { findUnique: vi.fn() },
		permission: { findFirst: vi.fn(async () => ({ role: "EDITOR" })) },
	},
}));
vi.mock("@/lib/utils/server/acting-profile", () => ({ writeActingPage: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));

import { switchProfileAction } from "@/lib/actions/session";
import { getSessionContext } from "@/lib/utils/server/session";
import { actingViewer } from "@/lib/utils/server/visibility";
import { updatePost } from "@/lib/utils/server/post";
import { updateEvent } from "@/lib/utils/server/event";
import { prisma } from "@/lib/utils/server/prisma";
import { writeActingPage } from "@/lib/utils/server/acting-profile";
import { DomainError } from "@/lib/utils/server/domain-error";
import { refresh } from "next/cache";

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(getSessionContext).mockResolvedValue({ userId: "laurel", activePageId: null });
	vi.mocked(actingViewer).mockResolvedValue({
		userId: "laurel",
		actingPageId: "page-a",
		ownUserIds: [],
		memberPageIds: ["page-a"],
		canPostAsPageIds: ["page-a"],
		hostedEventIds: [],
	});
	vi.mocked(prisma.post.findUnique).mockResolvedValue({ userId: "laurel" } as never);
	vi.mocked(prisma.event.findUnique).mockResolvedValue({ userId: "laurel" } as never);
});

describe("switchProfileAction", () => {
	test("a page you can act as writes the cookie and does not refresh", async () => {
		expect(await switchProfileAction({ pageId: "page-a" })).toEqual({ ok: true, data: undefined });
		expect(writeActingPage).toHaveBeenCalledWith("laurel", "page-a");
		expect(refresh).not.toHaveBeenCalled();
	});

	test("a page you can't act as is refused and the cookie is untouched", async () => {
		vi.mocked(actingViewer).mockResolvedValue(null);
		expect(await switchProfileAction({ pageId: "page-a" })).toMatchObject({ ok: false, error: "forbidden" });
		expect(writeActingPage).not.toHaveBeenCalled();
	});

	test("yourself clears the cookie", async () => {
		await switchProfileAction({ pageId: null });
		expect(actingViewer).not.toHaveBeenCalled();
		expect(writeActingPage).toHaveBeenCalledWith("laurel", null);
	});

	test("a page voice re-places the draft, then writes the cookie", async () => {
		await switchProfileAction({ pageId: "page-a", content: { kind: "post", id: "p1" } });
		expect(updatePost).toHaveBeenCalledWith(expect.anything(), "p1", { asPageId: "page-a" });
		expect(writeActingPage).toHaveBeenCalledWith("laurel", "page-a");
		expect(refresh).not.toHaveBeenCalled();
	});

	test("your own voice keeps the draft's page", async () => {
		await switchProfileAction({ pageId: null, content: { kind: "event", id: "e1" } });
		expect(updateEvent).toHaveBeenCalledWith(expect.anything(), "e1", { asPageId: null });
		expect(updateEvent).not.toHaveBeenCalledWith(expect.anything(), "e1", expect.objectContaining({ pageId: null }));
	});

	test("a draft you didn't start is refused by the save, and the profile does not switch", async () => {
		vi.mocked(updatePost).mockRejectedValue(new DomainError("You can only edit your own posts", "forbidden"));
		expect(await switchProfileAction({ pageId: null, content: { kind: "post", id: "p1" } })).toMatchObject({ ok: false, error: "forbidden" });
		expect(updatePost).toHaveBeenCalledWith(expect.anything(), "p1", { asPageId: null });
		expect(writeActingPage).not.toHaveBeenCalled();
	});

	test("a refused write does not switch", async () => {
		vi.mocked(updatePost).mockRejectedValue(new DomainError("Placement can only change while the post is a draft"));
		expect((await switchProfileAction({ pageId: "page-a", content: { kind: "post", id: "p1" } })).ok).toBe(false);
		expect(writeActingPage).not.toHaveBeenCalled();
	});
});
