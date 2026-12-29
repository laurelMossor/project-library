/**
 * One save: parse, then the next row in order, then only the columns that changed.
 */
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { ContentItem } from "@/lib/utils/server/content-changes";
import type { PostText } from "@/lib/types/content-change";

vi.mock("@/lib/utils/server/prisma", () => ({
	prisma: {
		user: { findUnique: vi.fn() },
		page: { findUnique: vi.fn() },
		post: { count: vi.fn() },
		event: { count: vi.fn() },
	},
}));
vi.mock("@/lib/utils/server/permission", async (importOriginal) => ({
	contentAuthority: (await importOriginal<typeof import("@/lib/utils/server/permission")>()).contentAuthority,
	eventAuthority: (await importOriginal<typeof import("@/lib/utils/server/permission")>()).eventAuthority,
	canEditContent: vi.fn(),
	canPlaceContent: vi.fn(),
	canPostAsPage: vi.fn(),
	getUserPermission: vi.fn(),
	grantPermission: vi.fn(),
	revokePermission: vi.fn(),
}));
vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));

import { decideContentChange, parseContentChange } from "@/lib/utils/server/content-changes";
import { prisma } from "@/lib/utils/server/prisma";
import { canEditContent, canPlaceContent, getUserPermission } from "@/lib/utils/server/permission";

function draft(over: Partial<ContentItem<PostText>> = {}): ContentItem<PostText> {
	return {
		id: "post-1",
		kind: "post",
		userId: "u1",
		pageId: null,
		asPageId: null,
		showOnAuthorProfile: false,
		isUpdateOrReply: false,
		status: "DRAFT",
		parentStatus: null,
		contentVisibility: "LISTED",
		pinnedAt: null,
		text: { title: "Title", content: "Body", tags: [], topics: [] },
		...over,
	};
}

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(canEditContent).mockResolvedValue(true);
	vi.mocked(canPlaceContent).mockResolvedValue(true);
	vi.mocked(getUserPermission).mockResolvedValue("MEMBER" as never);
	vi.mocked(prisma.user.findUnique).mockResolvedValue({ contentVisibility: "LISTED" } as never);
	vi.mocked(prisma.page.findUnique).mockResolvedValue({ contentVisibility: "FOLLOWERS_ONLY", allowMemberPosts: true } as never);
});

describe("parseContentChange", () => {
	test("drops an unknown parent and refuses status null", () => {
		const parsed = parseContentChange<PostText>("post", { status: "PUBLISHED", parent: { id: "nope" }, content: "Hi" });
		expect(parsed.change).toEqual({
			pageId: undefined,
			asPageId: undefined,
			showOnAuthorProfile: undefined,
			status: "PUBLISHED",
			pinned: undefined,
			contentVisibility: undefined,
		});
		expect(parsed.text).toEqual({ content: "Hi" });
		expect(() => parseContentChange("post", { status: null })).toThrow(/Invalid update/);
	});
});

describe("decideContentChange", () => {
	test("text, then a sent visibility, then publish, in that order", async () => {
		const next = await decideContentChange("u1", draft(), ...spread(parseContentChange<PostText>("post", {
			content: "Next",
			contentVisibility: "FOLLOWERS_ONLY",
			status: "PUBLISHED",
		})));
		expect(next.text.content).toBe("Next");
		expect(next.contentVisibility).toBe("FOLLOWERS_ONLY");
		expect(next.status).toBe("PUBLISHED");
	});

	test("a visibility it already has, an empty save, and publishing again change nothing that needs a check", async () => {
		await decideContentChange("u1", draft(), ...spread(parseContentChange("post", { contentVisibility: "LISTED" })));
		await decideContentChange("u1", draft(), ...spread(parseContentChange("post", {})));
		await decideContentChange("u1", draft({ status: "PUBLISHED" }), ...spread(parseContentChange("post", { status: "PUBLISHED" })));
		expect(canEditContent).not.toHaveBeenCalled();
	});

	test("switching from the page to yourself lowers a listed draft before a sent visibility is considered", async () => {
		const current = draft({ pageId: "page-1", asPageId: "page-1", contentVisibility: "LISTED" });
		const next = await decideContentChange("u1", current, ...spread(parseContentChange("post", { asPageId: null })));
		expect(next.asPageId).toBeNull();
		expect(next.pageId).toBe("page-1");
		expect(next.contentVisibility).toBe("FOLLOWERS_ONLY");
	});

	test("a member post sent a wider visibility is refused and not lowered", async () => {
		const current = draft({ pageId: "page-1", asPageId: null, contentVisibility: "FOLLOWERS_ONLY" });
		await expect(
			decideContentChange("u1", current, ...spread(parseContentChange("post", { contentVisibility: "LISTED" }))),
		).rejects.toThrow(/can't be Listed while it's set to Followers only/);
	});

	test("a reply cannot change its visibility", async () => {
		const current = draft({ isUpdateOrReply: true, parentPostId: "parent" } as Partial<ContentItem<PostText>>);
		await expect(
			decideContentChange("u1", current, ...spread(parseContentChange("post", { contentVisibility: "UNLISTED" }))),
		).rejects.toThrow(/follows what it updates/);
	});

	test("a reply under a draft parent cannot publish; under a published parent it can", async () => {
		const reply = { isUpdateOrReply: true, parentStatus: "DRAFT" as const };
		await expect(
			decideContentChange("u1", draft(reply), ...spread(parseContentChange("post", { status: "PUBLISHED" }))),
		).rejects.toThrow(/Publish what this updates first/);
		const next = await decideContentChange("u1", draft({ ...reply, parentStatus: "PUBLISHED" }), ...spread(parseContentChange("post", { status: "PUBLISHED" })));
		expect(next.status).toBe("PUBLISHED");
	});
});

function spread<T extends { change: unknown; text: unknown }>(parsed: T): [T["change"], T["text"]] {
	return [parsed.change, parsed.text];
}
