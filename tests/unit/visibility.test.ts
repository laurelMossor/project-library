/**
 * Visibility helper unit tests — shared primitives (isFollower/isMember),
 * unified gates (canViewProfile/canViewUser/canViewPage/canViewEvent/canViewPost),
 * requireViewableProfile, list filters, collectionVisibilityWhere, inheritance,
 * cascade, and the embed-selector privacy guard.
 *
 * Two-field model: profiles carry profileVisibility {PUBLIC,PRIVATE}; content carries a
 * derived visibility {LISTED,UNLISTED,PRIVATE}. Prisma is mocked so no DB is required.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";
import { ContentVisibility, ProfileVisibility } from "@prisma/client";
import type { ViewerContext } from "@/lib/utils/server/visibility";

vi.mock("@/lib/utils/server/prisma", () => ({
  prisma: {
    follow: { findFirst: vi.fn() },
    permission: { findMany: vi.fn(), findUnique: vi.fn(), findFirst: vi.fn() },
    post: { findUnique: vi.fn(), updateMany: vi.fn() },
    event: { findUnique: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
    user: { findUnique: vi.fn() },
    page: { findUnique: vi.fn() },
  },
}));

vi.mock("@/lib/utils/server/session", () => ({
  getSessionContext: vi.fn(),
}));

import {
  isFollower,
  isMember,
  canViewUser,
  canViewPage,
  canViewEvent,
  canViewPost,
  requireViewableProfile,
  resolveProfileAccess,
  profileListWhere,
  collectionVisibilityWhere,
  eventListWhere,
  postListWhere,
  resolveParentVisibility,
  syncDescendantVisibility,
  viewerFor,
  actingViewer,
  isViewerProfile,
  canManageFromProfile,
  voicesThatCanView,
} from "@/lib/utils/server/visibility";
import { publicUserEmbedFields } from "@/lib/utils/server/user";
import { publicPageEmbedFields } from "@/lib/utils/server/fields";
import { prisma } from "@/lib/utils/server/prisma";

// ── Fixtures ──────────────────────────────────────────────────────────────────

const ANON: ViewerContext = { userId: null, actingPageId: null, memberPageIds: [] };
const VIEWER: ViewerContext = { userId: "viewer-1", actingPageId: null, memberPageIds: [] };
const MEMBER: ViewerContext = { userId: "viewer-1", actingPageId: null, memberPageIds: ["page-1"] };
const OWNER: ViewerContext = { userId: "owner-1", actingPageId: null, memberPageIds: [] };

const followYes = () => vi.mocked(prisma.follow.findFirst).mockResolvedValue({ id: "f1" } as never);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.follow.findFirst).mockResolvedValue(null as never);
  vi.mocked(prisma.event.findMany).mockResolvedValue([] as never);
  vi.mocked(prisma.post.updateMany).mockResolvedValue({ count: 0 } as never);
  vi.mocked(prisma.event.updateMany).mockResolvedValue({ count: 0 } as never);
});

// ── primitives ──────────────────────────────────────────────────────────────

describe("relationship primitives", () => {
  test("isMember reflects memberPageIds", () => {
    expect(isMember(MEMBER, "page-1")).toBe(true);
    expect(isMember(VIEWER, "page-1")).toBe(false);
  });

  test("isFollower follows the follow edge", async () => {
    expect(await isFollower(VIEWER, "owner-1")).toBe(false);
    followYes();
    expect(await isFollower(VIEWER, "owner-1")).toBe(true);
  });
});

// ── canViewUser (profileVisibility) ───────────────────────────────────────────

describe("canViewUser", () => {
  test("PUBLIC → visible to anyone (anon)", async () => {
    expect(await canViewUser({ id: "owner-1", profileVisibility: ProfileVisibility.PUBLIC }, ANON)).toBe(true);
  });

  test("PRIVATE → not visible to anonymous or a logged-in non-follower", async () => {
    expect(await canViewUser({ id: "owner-1", profileVisibility: ProfileVisibility.PRIVATE }, ANON)).toBe(false);
    expect(await canViewUser({ id: "owner-1", profileVisibility: ProfileVisibility.PRIVATE }, VIEWER)).toBe(false);
  });

  test("PRIVATE → visible to a follower and to the user themselves", async () => {
    expect(await canViewUser({ id: "owner-1", profileVisibility: ProfileVisibility.PRIVATE }, OWNER)).toBe(true);
    followYes();
    expect(await canViewUser({ id: "owner-1", profileVisibility: ProfileVisibility.PRIVATE }, VIEWER)).toBe(true);
  });

  test("acting as a page uses that page's follow, not the person's", async () => {
    const acting = { userId: "viewer-1", actingPageId: "page-a", memberPageIds: ["page-a"] };
    expect(await canViewUser({ id: "owner-1", profileVisibility: ProfileVisibility.PRIVATE }, acting)).toBe(false);
    followYes();
    expect(await canViewUser({ id: "owner-1", profileVisibility: ProfileVisibility.PRIVATE }, acting)).toBe(true);
    expect(prisma.follow.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ followerId: null, followerPageId: "page-a", followingUserId: "owner-1" }),
    }));
  });

  test("a personal private profile stays locked while acting as a page that does not follow it", async () => {
    const acting = { userId: "owner-1", actingPageId: "page-a", memberPageIds: ["page-a"] };
    expect(await canViewUser({ id: "owner-1", profileVisibility: ProfileVisibility.PRIVATE }, acting)).toBe(false);
  });
});

// ── canViewPage (profileVisibility) ───────────────────────────────────────────

describe("canViewPage", () => {
  test("PUBLIC → visible to anyone", async () => {
    expect(await canViewPage({ id: "page-1", profileVisibility: ProfileVisibility.PUBLIC }, ANON)).toBe(true);
  });

  test("PRIVATE → visible to a member on their own profile, and to that page while acting as it", async () => {
    const page = { id: "page-1", profileVisibility: ProfileVisibility.PRIVATE };
    expect(await canViewPage(page, MEMBER)).toBe(true);
    expect(await canViewPage(page, { userId: "viewer-1", actingPageId: "page-1", memberPageIds: ["page-1"] })).toBe(true);
  });

  test("acting as page A does not open private page B the person belongs to", async () => {
    const actingAsA = { userId: "viewer-1", actingPageId: "page-a", memberPageIds: ["page-a"] };
    expect(await canViewPage({ id: "page-b", profileVisibility: ProfileVisibility.PRIVATE }, actingAsA)).toBe(false);
    expect(await canViewPage({ id: "page-b", profileVisibility: ProfileVisibility.PRIVATE }, MEMBER)).toBe(false);
    expect(await canViewPage({ id: "page-1", profileVisibility: ProfileVisibility.PRIVATE }, {
      userId: "viewer-1", actingPageId: null, memberPageIds: ["page-1", "page-b"],
    })).toBe(true);
  });

  test("PRIVATE → not visible to anon / non-member non-follower", async () => {
    expect(await canViewPage({ id: "page-1", profileVisibility: ProfileVisibility.PRIVATE }, ANON)).toBe(false);
    expect(await canViewPage({ id: "page-1", profileVisibility: ProfileVisibility.PRIVATE }, VIEWER)).toBe(false);
  });

  test("PRIVATE → visible to a member, and to a follower (no membership)", async () => {
    expect(await canViewPage({ id: "page-1", profileVisibility: ProfileVisibility.PRIVATE }, MEMBER)).toBe(true);
    followYes();
    expect(await canViewPage({ id: "page-1", profileVisibility: ProfileVisibility.PRIVATE }, VIEWER)).toBe(true);
  });
});

// ── canViewEvent (content visibility) ─────────────────────────────────────────

describe("canViewEvent", () => {
  const makeEvent = (visibility: ContentVisibility, pageId: string | null = null) => ({
    id: "event-1",
    userId: "owner-1",
    pageId,
    contentVisibility: visibility,
  });

  test("LISTED / UNLISTED → visible to anonymous", async () => {
    expect(await canViewEvent(makeEvent(ContentVisibility.LISTED), ANON)).toBe(true);
    expect(await canViewEvent(makeEvent(ContentVisibility.UNLISTED), ANON)).toBe(true);
  });

  test("PRIVATE standalone → anon/non-owner denied, owner allowed", async () => {
    expect(await canViewEvent(makeEvent(ContentVisibility.PRIVATE), ANON)).toBe(false);
    expect(await canViewEvent(makeEvent(ContentVisibility.PRIVATE), VIEWER)).toBe(false);
    expect(await canViewEvent(makeEvent(ContentVisibility.PRIVATE), OWNER)).toBe(true);
  });

  test("PRIVATE standalone → visible to the owner's follower", async () => {
    followYes();
    expect(await canViewEvent(makeEvent(ContentVisibility.PRIVATE), VIEWER)).toBe(true);
  });

  test("PRIVATE page event → member yes, non-member non-follower no, follower yes", async () => {
    expect(await canViewEvent(makeEvent(ContentVisibility.PRIVATE, "page-1"), MEMBER)).toBe(true);
    expect(await canViewEvent(makeEvent(ContentVisibility.PRIVATE, "page-1"), VIEWER)).toBe(false);
    followYes();
    expect(await canViewEvent(makeEvent(ContentVisibility.PRIVATE, "page-1"), VIEWER)).toBe(true);
  });
});

// ── canViewPost (content visibility) ──────────────────────────────────────────

describe("canViewPost", () => {
  const makePost = (visibility: ContentVisibility, pageId: string | null = null, eventId: string | null = null) => ({
    id: "post-1",
    userId: "owner-1",
    pageId,
    eventId,
    contentVisibility: visibility,
  });

  test("LISTED / UNLISTED → visible to anonymous", async () => {
    expect(await canViewPost(makePost(ContentVisibility.LISTED), ANON)).toBe(true);
    expect(await canViewPost(makePost(ContentVisibility.UNLISTED), ANON)).toBe(true);
  });

  test("PRIVATE standalone → author yes, anon no, follower yes", async () => {
    expect(await canViewPost(makePost(ContentVisibility.PRIVATE), ANON)).toBe(false);
    expect(await canViewPost(makePost(ContentVisibility.PRIVATE), OWNER)).toBe(true);
    followYes();
    expect(await canViewPost(makePost(ContentVisibility.PRIVATE), VIEWER)).toBe(true);
  });

  test("PRIVATE page post → member yes, non-member non-follower no, follower yes", async () => {
    expect(await canViewPost(makePost(ContentVisibility.PRIVATE, "page-1"), MEMBER)).toBe(true);
    expect(await canViewPost(makePost(ContentVisibility.PRIVATE, "page-1"), VIEWER)).toBe(false);
    followYes();
    expect(await canViewPost(makePost(ContentVisibility.PRIVATE, "page-1"), VIEWER)).toBe(true);
  });
});

// ── requireViewableProfile ──────────────────────────────────────────────────

describe("requireViewableProfile", () => {
  test("missing entity → null", async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue(null as never);
    expect(await requireViewableProfile("USER", "nope", ANON)).toBeNull();
  });

  test("public entity → returns it", async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ id: "u1", profileVisibility: ProfileVisibility.PUBLIC } as never);
    expect(await requireViewableProfile("USER", "u1", ANON)).toEqual({ id: "u1", profileVisibility: ProfileVisibility.PUBLIC });
  });

  test("private entity, non-follower → null", async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ id: "u1", profileVisibility: ProfileVisibility.PRIVATE } as never);
    expect(await requireViewableProfile("USER", "u1", VIEWER)).toBeNull();
  });
});

// ── list filters (global feeds/search) ────────────────────────────────────────

describe("profileListWhere — all profiles discoverable", () => {
  test("returns {} regardless of viewer (PRIVATE profiles show as search stubs)", () => {
    expect(profileListWhere("USER", ANON)).toEqual({});
    expect(profileListWhere("USER", VIEWER)).toEqual({});
    expect(profileListWhere("PAGE", ANON)).toEqual({});
    expect(profileListWhere("PAGE", MEMBER)).toEqual({});
  });
});

describe("eventListWhere / postListWhere — LISTED only, for every viewer", () => {
  const listed = { contentVisibility: { in: [ContentVisibility.LISTED] } };

  test("returns LISTED-only (the viewer is no longer an input)", () => {
    expect(eventListWhere()).toEqual(listed);
    expect(postListWhere()).toEqual(listed);
  });
});

// ── collectionVisibilityWhere (an entity's own collection) ────────────────────

describe("collectionVisibilityWhere", () => {
  const restricted = { contentVisibility: { in: [ContentVisibility.LISTED, ContentVisibility.UNLISTED] } };

  test("USER — owner sees all", async () => {
    expect(await collectionVisibilityWhere("USER", "owner-1", OWNER)).toEqual({});
  });
  test("USER — anon/non-follower restricted to LISTED+UNLISTED", async () => {
    expect(await collectionVisibilityWhere("USER", "owner-1", ANON)).toEqual(restricted);
    expect(await collectionVisibilityWhere("USER", "owner-1", VIEWER)).toEqual(restricted);
  });
  test("USER — follower sees all", async () => {
    followYes();
    expect(await collectionVisibilityWhere("USER", "owner-1", VIEWER)).toEqual({});
  });
  test("PAGE — member sees all; non-member restricted; follower sees all", async () => {
    expect(await collectionVisibilityWhere("PAGE", "page-1", MEMBER)).toEqual({});
    expect(await collectionVisibilityWhere("PAGE", "page-1", VIEWER)).toEqual(restricted);
    followYes();
    expect(await collectionVisibilityWhere("PAGE", "page-1", VIEWER)).toEqual({});
  });
});

// ── embed-selector privacy guard ──────────────────────────────────────────────

describe("embed selectors exclude sensitive profile fields", () => {
  const SENSITIVE = ["bio", "location", "interests", "aboutContent", "email", "elements"];

  test("publicUserEmbedFields carries no sensitive fields", () => {
    for (const key of SENSITIVE) {
      expect(Object.prototype.hasOwnProperty.call(publicUserEmbedFields, key)).toBe(false);
    }
  });

  test("publicPageEmbedFields carries no sensitive fields", () => {
    for (const key of [...SENSITIVE, "headline", "profileVisibility", "contentVisibility"]) {
      expect(Object.prototype.hasOwnProperty.call(publicPageEmbedFields, key)).toBe(false);
    }
  });
});

// ── resolveParentVisibility (inheritance for newly-created content) ───────────

describe("resolveParentVisibility", () => {
  test("page context wins and short-circuits — returns the page's contentVisibility", async () => {
    vi.mocked(prisma.page.findUnique).mockResolvedValue({ contentVisibility: ContentVisibility.PRIVATE } as never);
    expect(await resolveParentVisibility("owner-1", "page-1", "event-1")).toBe(ContentVisibility.PRIVATE);
    expect(prisma.event.findUnique).not.toHaveBeenCalled();
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  test("event context (no page) — returns the event's stored visibility", async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue({ contentVisibility: ContentVisibility.UNLISTED } as never);
    expect(await resolveParentVisibility("owner-1", null, "event-1")).toBe(ContentVisibility.UNLISTED);
  });

  test("parent-post context (no page/event) — inherits the parent post's visibility (finding 5)", async () => {
    vi.mocked(prisma.post.findUnique).mockResolvedValue({ contentVisibility: ContentVisibility.PRIVATE } as never);
    expect(await resolveParentVisibility("owner-1", null, null, "parent-1")).toBe(ContentVisibility.PRIVATE);
    // Falls through to the parent-post branch — the author's own default is never consulted.
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  test("page still short-circuits ahead of a parent post", async () => {
    vi.mocked(prisma.page.findUnique).mockResolvedValue({ contentVisibility: ContentVisibility.UNLISTED } as never);
    expect(await resolveParentVisibility("owner-1", "page-1", null, "parent-1")).toBe(ContentVisibility.UNLISTED);
    expect(prisma.post.findUnique).not.toHaveBeenCalled();
  });

  test("standalone (no page/event) — returns the author's contentVisibility", async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ contentVisibility: ContentVisibility.PRIVATE } as never);
    expect(await resolveParentVisibility("owner-1")).toBe(ContentVisibility.PRIVATE);
  });

  test("missing parent row → defaults to LISTED (doesn't crash)", async () => {
    vi.mocked(prisma.page.findUnique).mockResolvedValue(null as never);
    expect(await resolveParentVisibility("owner-1", "missing-page")).toBe(ContentVisibility.LISTED);
  });
});

// ── syncDescendantVisibility (cascade when a parent's contentVisibility changes) ─

describe("syncDescendantVisibility", () => {
  test("PAGE → cascades to page posts, its events, those events' posts, and replies to event posts", async () => {
    vi.mocked(prisma.event.findMany).mockResolvedValue([{ id: "e1" }, { id: "e2" }] as never);

    await syncDescendantVisibility("PAGE", "page-1", ContentVisibility.PRIVATE);

    // Direct page posts — replies to page posts share the parent's pageId (INV-3), so this catches them too.
    expect(prisma.post.updateMany).toHaveBeenCalledWith({
      where: { pageId: "page-1" },
      data: { contentVisibility: ContentVisibility.PRIVATE },
    });
    expect(prisma.event.updateMany).toHaveBeenCalledWith({
      where: { pageId: "page-1" },
      data: { contentVisibility: ContentVisibility.PRIVATE },
    });
    expect(prisma.post.updateMany).toHaveBeenCalledWith({
      where: { eventId: { in: ["e1", "e2"] } },
      data: { contentVisibility: ContentVisibility.PRIVATE },
    });
    // Replies to those event posts (pageId null) — reachable only via the parentPost relation.
    expect(prisma.post.updateMany).toHaveBeenCalledWith({
      where: { parentPost: { eventId: { in: ["e1", "e2"] } } },
      data: { contentVisibility: ContentVisibility.PRIVATE },
    });
  });

  test("USER → standalone content cascades, but NOT replies to page/event posts (Gap 2)", async () => {
    await syncDescendantVisibility("USER", "owner-1", ContentVisibility.PRIVATE);
    // Standalone posts are constrained to top level (parentPostId null) so page/event-post
    // replies — which carry pageId null — are not swept in.
    expect(prisma.post.updateMany).toHaveBeenCalledWith({
      where: { userId: "owner-1", pageId: null, eventId: null, parentPostId: null },
      data: { contentVisibility: ContentVisibility.PRIVATE },
    });
    // Replies to the user's own standalone posts are reached explicitly via parentPost.
    expect(prisma.post.updateMany).toHaveBeenCalledWith({
      where: { parentPost: { userId: "owner-1", pageId: null, eventId: null } },
      data: { contentVisibility: ContentVisibility.PRIVATE },
    });
    expect(prisma.event.updateMany).toHaveBeenCalledWith({
      where: { userId: "owner-1", pageId: null },
      data: { contentVisibility: ContentVisibility.PRIVATE },
    });
  });

  test("EVENT → cascades to event posts and replies to them", async () => {
    await syncDescendantVisibility("EVENT", "event-1", ContentVisibility.UNLISTED);
    expect(prisma.post.updateMany).toHaveBeenCalledWith({
      where: { eventId: { in: ["event-1"] } },
      data: { contentVisibility: ContentVisibility.UNLISTED },
    });
    expect(prisma.post.updateMany).toHaveBeenCalledWith({
      where: { parentPost: { eventId: { in: ["event-1"] } } },
      data: { contentVisibility: ContentVisibility.UNLISTED },
    });
    expect(prisma.event.updateMany).not.toHaveBeenCalled();
  });

  test("POST → cascades to a post's replies (Gap 1: page post flip reaches its reply)", async () => {
    await syncDescendantVisibility("POST", "post-1", ContentVisibility.PRIVATE);
    expect(prisma.post.updateMany).toHaveBeenCalledWith({
      where: { parentPostId: "post-1" },
      data: { contentVisibility: ContentVisibility.PRIVATE },
    });
  });

  test("uses the provided transaction client, not the global prisma", async () => {
    const tx = {
      post: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
      event: { findMany: vi.fn().mockResolvedValue([]), updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
    };
    await syncDescendantVisibility("POST", "post-1", ContentVisibility.PRIVATE, tx as never);
    expect(tx.post.updateMany).toHaveBeenCalledTimes(1);
    expect(prisma.post.updateMany).not.toHaveBeenCalled();
  });
});

// ── resolveProfileAccess — tri-state gate for the SSR dispatcher ──────────────

describe("resolveProfileAccess", () => {
  test("PUBLIC → FULL for anyone", async () => {
    expect(await resolveProfileAccess("USER", { id: "owner-1", profileVisibility: ProfileVisibility.PUBLIC }, ANON)).toBe("FULL");
    expect(await resolveProfileAccess("PAGE", { id: "page-9", profileVisibility: ProfileVisibility.PUBLIC }, ANON)).toBe("FULL");
  });

  test("PRIVATE, logged-in non-member → LOCKED (stub)", async () => {
    expect(await resolveProfileAccess("USER", { id: "owner-1", profileVisibility: ProfileVisibility.PRIVATE }, VIEWER)).toBe("LOCKED");
    expect(await resolveProfileAccess("PAGE", { id: "page-9", profileVisibility: ProfileVisibility.PRIVATE }, VIEWER)).toBe("LOCKED");
  });

  test("PRIVATE, anonymous viewer → LOCKED (discoverable stub, no longer existence-denied)", async () => {
    expect(await resolveProfileAccess("USER", { id: "owner-1", profileVisibility: ProfileVisibility.PRIVATE }, ANON)).toBe("LOCKED");
    expect(await resolveProfileAccess("PAGE", { id: "page-9", profileVisibility: ProfileVisibility.PRIVATE }, ANON)).toBe("LOCKED");
  });

  test("PRIVATE with an edge (follower / member / owner) → FULL", async () => {
    expect(await resolveProfileAccess("PAGE", { id: "page-1", profileVisibility: ProfileVisibility.PRIVATE }, MEMBER)).toBe("FULL");
    expect(await resolveProfileAccess("USER", { id: "viewer-1", profileVisibility: ProfileVisibility.PRIVATE }, VIEWER)).toBe("FULL");
    followYes();
    expect(await resolveProfileAccess("USER", { id: "owner-1", profileVisibility: ProfileVisibility.PRIVATE }, VIEWER)).toBe("FULL");
  });
});

// ── One profile at a time (rule 1a) ─────────────────────────────────────────────
// The viewer is the profile the session is on. These pin the enforcement point: how the viewer is
// built, and that every gate reads that profile's edges — never the person's while acting as a page.

describe("actingViewer — exactly this page, or nothing", () => {
  test("an ADMIN/EDITOR page → that page", async () => {
    vi.mocked(prisma.permission.findUnique).mockResolvedValue({ role: "EDITOR" } as never);
    expect(await actingViewer("viewer-1", "page-a")).toEqual({ userId: "viewer-1", actingPageId: "page-a", memberPageIds: ["page-a"] });
  });

  test("no role → null, and it does not fall back to the person", async () => {
    vi.mocked(prisma.permission.findUnique).mockResolvedValue(null);
    expect(await actingViewer("viewer-1", "page-a")).toBeNull();
    expect(prisma.permission.findMany).not.toHaveBeenCalled();
  });
});

describe("viewerFor — the one viewer", () => {
  test("anonymous → no profile", async () => {
    expect(await viewerFor(null, "page-a")).toEqual(ANON);
  });

  test("an ADMIN/EDITOR page → acting as it; it sees only its own page", async () => {
    vi.mocked(prisma.permission.findUnique).mockResolvedValue({ role: "EDITOR" } as never);
    expect(await viewerFor("viewer-1", "page-a")).toEqual({ userId: "viewer-1", actingPageId: "page-a", memberPageIds: ["page-a"] });
    expect(prisma.permission.findMany).not.toHaveBeenCalled();
  });

  test.each([
    ["a MEMBER-only page", { role: "MEMBER" }],
    ["a revoked role, or a page id that was never theirs", null],
  ])("%s → the personal viewer with all of the person's roles", async (_label, row) => {
    vi.mocked(prisma.permission.findUnique).mockResolvedValue(row as never);
    vi.mocked(prisma.permission.findMany).mockResolvedValue([{ resourceId: "page-a" }, { resourceId: "page-c" }] as never);
    expect(await viewerFor("viewer-1", "page-a")).toEqual({
      userId: "viewer-1",
      actingPageId: null,
      memberPageIds: ["page-a", "page-c"],
    });
  });
});

describe("content gates while acting as a page", () => {
  const ACTING_A: ViewerContext = { userId: "viewer-1", actingPageId: "page-a", memberPageIds: ["page-a"] };
  const post = (over: Partial<{ userId: string; pageId: string | null }>) => ({
    id: "post-1", userId: "owner-1", pageId: null, eventId: null, contentVisibility: ContentVisibility.PRIVATE, ...over,
  });

  test("a PRIVATE post on a page the person belongs to is hidden while acting as another page", async () => {
    const onC = post({ pageId: "page-c" });
    expect(await canViewPost(onC, { ...VIEWER, memberPageIds: ["page-a", "page-c"] })).toBe(true);
    expect(await canViewPost(onC, ACTING_A)).toBe(false);
    expect(await canViewEvent({ id: "e1", userId: "owner-1", pageId: "page-c", contentVisibility: ContentVisibility.PRIVATE }, ACTING_A)).toBe(false);
  });

  test("your own personal PRIVATE post is hidden while acting as a page that doesn't follow you", async () => {
    expect(await canViewPost(post({ userId: "viewer-1" }), ACTING_A)).toBe(false);
    expect(await canViewPost(post({ userId: "viewer-1" }), VIEWER)).toBe(true);
  });

  test("the page's own PRIVATE post is visible while acting as it", async () => {
    expect(await canViewPost(post({ pageId: "page-a" }), ACTING_A)).toBe(true);
  });

  test("a removed author loses sight of their own PRIVATE post on that page (no author shortcut)", async () => {
    // viewer-1 wrote it, but holds no role on page-c and doesn't follow it any more.
    expect(await canViewPost(post({ userId: "viewer-1", pageId: "page-c" }), VIEWER)).toBe(false);
  });
});

describe("isViewerProfile / canManageFromProfile", () => {
  const ACTING_A: ViewerContext = { userId: "viewer-1", actingPageId: "page-a", memberPageIds: ["page-a"] };

  test("your personal profile is yours only while you're on it", () => {
    expect(isViewerProfile(VIEWER, { type: "USER", id: "viewer-1" })).toBe(true);
    expect(isViewerProfile(ACTING_A, { type: "USER", id: "viewer-1" })).toBe(false);
    expect(isViewerProfile(ACTING_A, { type: "PAGE", id: "page-a" })).toBe(true);
    expect(isViewerProfile(ANON, { type: "USER", id: "viewer-1" })).toBe(false);
  });

  test("manage controls: as yourself (by role), or acting as that page — never from another page", async () => {
    vi.mocked(prisma.permission.findFirst).mockResolvedValue({ role: "ADMIN" } as never);
    expect(await canManageFromProfile(VIEWER, "page-b")).toBe(true);
    expect(await canManageFromProfile(ACTING_A, "page-a")).toBe(true);
    expect(await canManageFromProfile(ACTING_A, "page-b")).toBe(false);
    expect(await canManageFromProfile(ANON, "page-b")).toBe(false);
    vi.mocked(prisma.permission.findFirst).mockResolvedValue(null as never);
    expect(await canManageFromProfile(VIEWER, "page-b")).toBe(false);
  });
});

describe("voicesThatCanView — the comment picker's options", () => {
  test("only the voices that can see the post; a page that can't is left out", async () => {
    // A PRIVATE personal post by owner-1. The person follows owner-1; page-a does; page-b doesn't.
    vi.mocked(prisma.post.findUnique).mockResolvedValue({
      id: "post-1", userId: "owner-1", pageId: null, asPageId: null, showOnAuthorProfile: false,
      eventId: null, parentPostId: null, status: "PUBLISHED", contentVisibility: ContentVisibility.PRIVATE,
    } as never);
    vi.mocked(prisma.permission.findMany).mockImplementation((async (args: { where: { role?: unknown } }) =>
      args.where.role ? [{ resourceId: "page-a" }, { resourceId: "page-b" }] : []) as never);
    vi.mocked(prisma.permission.findUnique).mockResolvedValue({ role: "ADMIN" } as never);
    vi.mocked(prisma.follow.findFirst).mockImplementation((async (args: { where: { followerId: string | null; followerPageId: string | null } }) =>
      args.where.followerId === "viewer-1" || args.where.followerPageId === "page-a" ? { id: "f" } : null) as never);

    expect(await voicesThatCanView("viewer-1", { type: "POST", id: "post-1" })).toEqual([null, "page-a"]);
  });
});
