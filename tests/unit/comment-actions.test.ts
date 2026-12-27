/**
 * Integration-style tests for the comment Server Actions — the feature's security boundary
 * that comment-guards.test.ts (which mocks the visibility layer) cannot cover.
 *
 * Design: mock ONLY the real seams — `prisma`, `getSessionContext`, and the Next request
 * plumbing (`headers`, `refresh`) — and let the genuine gate run: authedAction →
 * viewerContextFor → requireViewablePost/Event → isContentOwner →
 * canActAsEntity → canPostAsPage → createComment → canModerateComment/canEditComment.
 * So a broken gate actually fails a test, rather than the test echoing a mocked verdict.
 * Rate limiting and activity are stubbed as orthogonal concerns.
 *
 * Listing comments is a server-page read (post/event detail pages) behind the parent's
 * own visibility gate, so it has no separate entry point to test here.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/utils/server/prisma", () => ({
	prisma: {
		post: { findUnique: vi.fn(), findFirst: vi.fn() },
		event: { findUnique: vi.fn(), findFirst: vi.fn() },
		permission: { findMany: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn() },
		follow: { findFirst: vi.fn() },
		comment: { findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn(), delete: vi.fn(), update: vi.fn() },
		handle: { findMany: vi.fn() },
	},
}));
vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));
vi.mock("@/lib/utils/server/rate-limit", () => ({ isRateLimited: vi.fn().mockResolvedValue(false) }));
vi.mock("@/lib/utils/server/activity", () => ({ emitActivity: vi.fn() }));
vi.mock("next/headers", () => ({
	headers: vi.fn(async () => new Headers()),
	// No invite cookie: the viewer carries no linkedInviteIds.
	cookies: vi.fn(async () => ({ get: () => undefined })),
}));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));

import { addCommentAction, deleteCommentAction, editCommentAction } from "@/lib/actions/comment";
import { prisma } from "@/lib/utils/server/prisma";
import { getSessionContext } from "@/lib/utils/server/session";

// --- seam helpers -----------------------------------------------------------

/** Set the session identity (null = anonymous), optionally pointed at a page. */
function asViewer(userId: string | null, activePageId: string | null = null) {
	vi.mocked(getSessionContext).mockResolvedValue(userId ? { userId, activePageId } : (null as never));
}

type PostRow = { userId: string; pageId: string | null; status: "DRAFT" | "PUBLISHED"; contentVisibility: string; asPageId?: string | null };
let postRow: Record<string, unknown> | null = null;
let eventRow: Record<string, unknown> | null = null;

/** The query is the gate. Answer it from the stored row and the follow mock. */
async function rowMatches(row: Record<string, unknown> | null, where: unknown): Promise<boolean> {
	if (!row) return false;
	const text = JSON.stringify(where);
	if (row.status === "DRAFT") {
		const voice = row.asPageId
			? text.includes(`"asPageId":{"in":["${row.asPageId}"]}`)
			: text.includes(`"userId":{"in":["${row.userId}"]}`);
		return voice;
	}
	if (row.contentVisibility === "LISTED" || row.contentVisibility === "UNLISTED") return true;
	const pages = text.match(/"pageId":\{"in":\[(.*?)\]\}/)?.[1] ?? "";
	if (row.pageId && pages.includes(`"${row.pageId}"`)) return true;
	const follow = text.match(/"followerId":(null|"[^"]*"),"followerPageId":(null|"[^"]*")/);
	if (!follow) return false;
	const id = (raw: string) => (raw === "null" ? null : raw.slice(1, -1));
	const edge = await prisma.follow.findFirst({
		where: { followerId: id(follow[1]), followerPageId: id(follow[2]) },
	} as never);
	return edge !== null;
}

function mockPost(row: PostRow) {
	postRow = { id: "p1", eventId: null, parentPostId: null, asPageId: null, showOnAuthorProfile: false, ...row };
	vi.mocked(prisma.post.findUnique).mockResolvedValue(postRow as never);
}
function mockEvent(row: PostRow) {
	eventRow = { id: "e1", asPageId: null, showOnAuthorProfile: false, ...row };
	vi.mocked(prisma.event.findUnique).mockResolvedValue(eventRow as never);
}
/** The comment row returned by getCommentForModeration (its author + parent target). */
function mockComment(row: { authorId: string; postId?: string | null; eventId?: string | null; asPageId?: string | null }) {
	vi.mocked(prisma.comment.findUnique).mockResolvedValue({
		id: "c1", postId: null, eventId: null, asPageId: null, ...row,
	} as never);
}

const onPost = (content: string, as: string | null = null) => addCommentAction({ parent: { kind: "post", id: "p1" }, content, as });

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(prisma.permission.findMany).mockResolvedValue([] as never); // viewer manages no pages
	vi.mocked(prisma.permission.findFirst).mockResolvedValue(null as never); // no ADMIN/EDITOR
	vi.mocked(prisma.permission.findUnique).mockResolvedValue(null as never); // no role → viewer is the person
	vi.mocked(prisma.follow.findFirst).mockResolvedValue(null as never); // no follow edge
	vi.mocked(prisma.comment.findMany).mockResolvedValue([] as never);
	vi.mocked(prisma.comment.create).mockResolvedValue({ id: "c1", authorId: "owner", content: "hi" } as never);
	vi.mocked(prisma.comment.delete).mockResolvedValue({} as never);
	vi.mocked(prisma.comment.update).mockResolvedValue({ id: "c1", content: "edited" } as never);
	vi.mocked(prisma.handle.findMany).mockResolvedValue([] as never);
	postRow = null;
	eventRow = null;
	vi.mocked(prisma.post.findFirst).mockImplementation((async (args: { where: unknown }) =>
		(await rowMatches(postRow, args.where)) ? postRow : null) as never);
	vi.mocked(prisma.event.findFirst).mockImplementation((async (args: { where: unknown }) =>
		(await rowMatches(eventRow, args.where)) ? eventRow : null) as never);
});

const PUBLIC_POST: PostRow = { userId: "owner", pageId: null, status: "PUBLISHED", contentVisibility: "LISTED" };

describe("addCommentAction — auth + parent gate", () => {
	test("anonymous → unauthorized (never reaches the parent)", async () => {
		asViewer(null);
		expect(await onPost("hi")).toMatchObject({ ok: false, error: "unauthorized" });
		expect(prisma.post.findFirst).not.toHaveBeenCalled();
	});

	test("PRIVATE parent, viewer has no follow edge → not_found (real edge check runs)", async () => {
		asViewer("stranger");
		mockPost({ userId: "owner", pageId: null, status: "PUBLISHED", contentVisibility: "FOLLOWERS_ONLY" });
		expect(await onPost("hi")).toMatchObject({ ok: false, error: "not_found" });
		expect(prisma.follow.findFirst).toHaveBeenCalled(); // the gate genuinely queried the edge
		expect(prisma.comment.create).not.toHaveBeenCalled();
	});

	test("PRIVATE event parent → not_found (event branch)", async () => {
		asViewer("stranger");
		mockEvent({ userId: "owner", pageId: null, status: "PUBLISHED", contentVisibility: "FOLLOWERS_ONLY" });
		const result = await addCommentAction({ parent: { kind: "event", id: "e1" }, content: "hi", as: null });
		expect(result).toMatchObject({ ok: false, error: "not_found" });
		expect(prisma.comment.create).not.toHaveBeenCalled();
	});

	test("DRAFT parent, non-owner → not_found (real isContentOwner runs)", async () => {
		asViewer("stranger");
		mockPost({ userId: "owner", pageId: null, status: "DRAFT", contentVisibility: "LISTED" });
		expect(await onPost("hi")).toMatchObject({ ok: false, error: "not_found" });
		expect(prisma.comment.create).not.toHaveBeenCalled();
	});

	test("owner comments on their own viewable post → ok", async () => {
		asViewer("owner");
		mockPost(PUBLIC_POST);
		expect(await onPost("hi")).toEqual({ ok: true, data: undefined });
		expect(prisma.comment.create).toHaveBeenCalled();
	});

	test("acting as a page you edit → the comment speaks as that page (voice from the session)", async () => {
		asViewer("u1", "page-x");
		mockPost(PUBLIC_POST);
		vi.mocked(prisma.permission.findUnique).mockResolvedValue({ role: "EDITOR" } as never); // real getActingRole
		vi.mocked(prisma.permission.findFirst).mockResolvedValue({ role: "EDITOR" } as never); // real canPostAsPage
		expect(await onPost("hi", "page-x")).toEqual({ ok: true, data: undefined });
		expect(prisma.comment.create).toHaveBeenCalledWith(expect.objectContaining({
			data: expect.objectContaining({ authorId: "u1", asPageId: "page-x" }),
		}));
	});

	test("session points at a page you can't act as → you speak as yourself, never the page", async () => {
		asViewer("u1", "page-x");
		mockPost(PUBLIC_POST);
		// No manage role on the page (beforeEach), so viewerFor drops it.
		expect(await onPost("hi")).toEqual({ ok: true, data: undefined });
		expect(prisma.comment.create).toHaveBeenCalledWith(expect.objectContaining({
			data: expect.objectContaining({ asPageId: null }),
		}));
	});

	test("a client asPageId is ignored — the voice is the session's profile", async () => {
		asViewer("u1");
		mockPost(PUBLIC_POST);
		const result = await addCommentAction({ parent: { kind: "post", id: "p1" }, content: "hi", as: null, asPageId: "page-x" } as never);
		expect(result).toEqual({ ok: true, data: undefined });
		expect(prisma.comment.create).toHaveBeenCalledWith(expect.objectContaining({
			data: expect.objectContaining({ asPageId: null }),
		}));
	});

	test("acting as a page that can't see a PRIVATE post → not_found, even though the person could", async () => {
		asViewer("u1", "page-x");
		mockPost({ userId: "owner", pageId: null, status: "PUBLISHED", contentVisibility: "FOLLOWERS_ONLY" });
		vi.mocked(prisma.permission.findUnique).mockResolvedValue({ role: "ADMIN" } as never);
		// The person follows the owner; page-x does not. Only the page's edge counts while acting as it.
		vi.mocked(prisma.follow.findFirst).mockImplementation((async (args: { where: { followerId: string | null } }) =>
			args.where.followerId === "u1" ? { id: "f-personal" } : null) as never);
		expect(await onPost("hi", "page-x")).toMatchObject({ ok: false, error: "not_found" });
		expect(prisma.comment.create).not.toHaveBeenCalled();
	});

	test("an empty comment → invalid", async () => {
		asViewer("owner");
		mockPost(PUBLIC_POST);
		expect(await onPost("   ")).toMatchObject({ ok: false, error: "invalid" });
		expect(prisma.comment.create).not.toHaveBeenCalled();
	});
});

describe("deleteCommentAction — 404-before-403, then moderation authz", () => {
	test("parent unviewable → not_found (hidden parent can't be probed via its comment)", async () => {
		asViewer("stranger");
		mockComment({ authorId: "someone", postId: "p1" });
		mockPost({ userId: "owner", pageId: null, status: "PUBLISHED", contentVisibility: "FOLLOWERS_ONLY" });
		expect(await deleteCommentAction({ id: "c1" })).toMatchObject({ ok: false, error: "not_found" });
		expect(prisma.comment.delete).not.toHaveBeenCalled();
	});

	test("viewable parent, unrelated viewer → forbidden", async () => {
		asViewer("stranger");
		mockComment({ authorId: "someone", postId: "p1" });
		mockPost(PUBLIC_POST);
		expect(await deleteCommentAction({ id: "c1" })).toMatchObject({ ok: false, error: "forbidden" });
		expect(prisma.comment.delete).not.toHaveBeenCalled();
	});

	test("content owner may delete someone else's comment → ok", async () => {
		asViewer("owner");
		mockComment({ authorId: "someone", postId: "p1" });
		mockPost(PUBLIC_POST); // post.userId === "owner"
		expect(await deleteCommentAction({ id: "c1" })).toMatchObject({ ok: true });
		expect(prisma.comment.delete).toHaveBeenCalledWith({ where: { id: "c1" } });
	});

	test("author may delete their own comment → ok", async () => {
		asViewer("author1");
		mockComment({ authorId: "author1", postId: "p1" });
		mockPost(PUBLIC_POST); // author1 is not the post owner
		expect(await deleteCommentAction({ id: "c1" })).toMatchObject({ ok: true });
		expect(prisma.comment.delete).toHaveBeenCalled();
	});

	// Finding 6 / §5.4: a co-host moderates their event's comments, through `eventAuthority`.
	test("a co-host may delete a comment on their event → ok (HOST row for this event only)", async () => {
		asViewer("cohost");
		mockComment({ authorId: "someone", eventId: "e1" });
		mockEvent({ userId: "creator", pageId: null, status: "PUBLISHED", contentVisibility: "LISTED" });
		vi.mocked(prisma.permission.findFirst).mockImplementation((async (args: { where: Record<string, unknown> }) => {
			const w = args.where;
			const isHostRow = w.userId === "cohost" && w.resourceId === "e1" && w.resourceType === "EVENT"
				&& JSON.stringify(w.role) === JSON.stringify({ in: ["HOST"] });
			return isHostRow ? { id: "perm-host" } : null;
		}) as never);

		expect(await deleteCommentAction({ id: "c1" })).toMatchObject({ ok: true });
		expect(prisma.comment.delete).toHaveBeenCalledWith({ where: { id: "c1" } });
	});

	test("someone who hosts a different event may not delete → forbidden", async () => {
		asViewer("cohost");
		mockComment({ authorId: "someone", eventId: "e1" });
		mockEvent({ userId: "creator", pageId: null, status: "PUBLISHED", contentVisibility: "LISTED" });
		vi.mocked(prisma.permission.findFirst).mockImplementation((async (args: { where: Record<string, unknown> }) =>
			args.where.resourceId === "other-event" ? { id: "perm-host" } : null) as never);

		expect(await deleteCommentAction({ id: "c1" })).toMatchObject({ ok: false, error: "forbidden" });
		expect(prisma.comment.delete).not.toHaveBeenCalled();
	});
});

describe("editCommentAction — author-only edit (distinct from moderation)", () => {
	test("a content owner who is NOT the author cannot edit → forbidden", async () => {
		asViewer("owner"); // owns the post, but didn't write the comment
		mockComment({ authorId: "someone", postId: "p1" });
		mockPost(PUBLIC_POST);
		expect(await editCommentAction({ id: "c1", content: "rewrite" })).toMatchObject({ ok: false, error: "forbidden" });
		expect(prisma.comment.update).not.toHaveBeenCalled();
	});

	test("the author may edit their own comment → ok", async () => {
		asViewer("author1");
		mockComment({ authorId: "author1", postId: "p1" });
		mockPost(PUBLIC_POST);
		expect(await editCommentAction({ id: "c1", content: "edited" })).toMatchObject({ ok: true });
		expect(prisma.comment.update).toHaveBeenCalled();
	});

	test("the author of an as-page comment who no longer manages the page cannot edit → forbidden", async () => {
		asViewer("author1");
		mockComment({ authorId: "author1", postId: "p1", asPageId: "page-1" });
		mockPost(PUBLIC_POST);
		// beforeEach: permission.findFirst → null, i.e. no ADMIN/EDITOR row on page-1 anymore
		expect(await editCommentAction({ id: "c1", content: "rewrite as the page" })).toMatchObject({ ok: false, error: "forbidden" });
		expect(prisma.comment.update).not.toHaveBeenCalled();
	});

	test("a current editor may still edit their as-page comment → ok", async () => {
		asViewer("author1");
		mockComment({ authorId: "author1", postId: "p1", asPageId: "page-1" });
		mockPost(PUBLIC_POST);
		vi.mocked(prisma.permission.findFirst).mockResolvedValue({ role: "EDITOR" } as never);
		expect(await editCommentAction({ id: "c1", content: "edited" })).toMatchObject({ ok: true });
		expect(prisma.comment.update).toHaveBeenCalled();
	});
});
