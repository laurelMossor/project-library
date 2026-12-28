/**
 * updatePost writes only what changed. A reply's placement follows its parent.
 * Re-parenting a draft copies the new placement and the destination's visibility onto replies.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";

const tx = {
  $executeRaw: vi.fn().mockResolvedValue(0),
  post: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
  user: { findUnique: vi.fn().mockResolvedValue({ profileVisibility: "PUBLIC", contentVisibility: "LISTED" }) },
  page: { findUnique: vi.fn().mockResolvedValue({ profileVisibility: "PUBLIC", contentVisibility: "FOLLOWERS_ONLY" }) },
};

vi.mock("@/lib/utils/server/prisma", () => ({
  prisma: {
    $transaction: vi.fn(async (cb: (t: typeof tx) => unknown) => cb(tx)),
    post: { findFirst: vi.fn(), count: vi.fn().mockResolvedValue(0) },
    event: { count: vi.fn().mockResolvedValue(0) },
    user: { findUnique: vi.fn().mockResolvedValue({ contentVisibility: "LISTED" }) },
    page: { findUnique: vi.fn().mockResolvedValue({ contentVisibility: "FOLLOWERS_ONLY", allowMemberPosts: true }) },
    imageAttachment: { count: vi.fn().mockResolvedValue(0) },
  },
}));
vi.mock("@/lib/utils/server/permission", async (importOriginal) => ({
  contentAuthority: (await importOriginal<typeof import("@/lib/utils/server/permission")>()).contentAuthority,
  eventAuthority: (await importOriginal<typeof import("@/lib/utils/server/permission")>()).eventAuthority,
  canPostAsPage: vi.fn().mockResolvedValue(true),
  getUserPermission: vi.fn().mockResolvedValue("ADMIN"),
  canEditContent: vi.fn().mockResolvedValue(true),
  canPlaceContent: vi.fn().mockResolvedValue(true),
  canModerateContent: vi.fn().mockResolvedValue(true),
}));
vi.mock("@/lib/utils/server/user", () => ({ publicUserEmbedFields: {} }));
vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));

import { updatePost } from "@/lib/utils/server/post";
import { prisma } from "@/lib/utils/server/prisma";
import { canEditContent, canPostAsPage } from "@/lib/utils/server/permission";

const viewer = { userId: "u1", actingPageId: null, ownUserIds: ["u1"], memberPageIds: [], canPostAsPageIds: [], hostedEventIds: [] };
const patch = (id: string, data: unknown) => updatePost(viewer, id, data);

function row(over: Record<string, unknown> = {}) {
  vi.mocked(prisma.post.findFirst).mockResolvedValue({
    id: "post-1", userId: "u1", pageId: null, asPageId: null, showOnAuthorProfile: false,
    parentPostId: null, eventId: null, status: "DRAFT", contentVisibility: "LISTED", pinnedAt: null,
    title: "Title", content: "Body", tags: [], topics: [],
    ...over,
  } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  tx.post.updateMany.mockResolvedValue({ count: 1 });
  vi.mocked(canPostAsPage).mockResolvedValue(true as never);
  vi.mocked(canEditContent).mockResolvedValue(true);
  vi.mocked(prisma.user.findUnique).mockResolvedValue({ contentVisibility: "LISTED" } as never);
  vi.mocked(prisma.page.findUnique).mockResolvedValue({ contentVisibility: "FOLLOWERS_ONLY", allowMemberPosts: true } as never);
});

describe("updatePost", () => {
  test("a reply's placement follows its parent", async () => {
    row({ id: "reply-1", pageId: "page-A", parentPostId: "parent-1", status: "PUBLISHED" });
    await expect(patch("reply-1", { pageId: "page-B" })).rejects.toMatchObject({
      message: expect.stringMatching(/follows what it updates/i),
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  test("a published post's placement can't change", async () => {
    row({ pageId: "page-A", asPageId: null, status: "PUBLISHED" });
    await expect(patch("post-1", { pageId: "page-B" })).rejects.toMatchObject({
      message: expect.stringMatching(/can't change after it's published/i),
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  test("re-parenting a draft copies the new placement and visibility onto replies", async () => {
    row({ pageId: "page-A" });
    await patch("post-1", { pageId: "page-B" });
    expect(tx.post.updateMany).toHaveBeenCalledWith({
      where: { parentPostId: "post-1" },
      data: { pageId: "page-B", contentVisibility: "FOLLOWERS_ONLY" },
    });
  });

  test("a page manager can pin a member post without editing it", async () => {
    vi.mocked(canEditContent).mockResolvedValue(false);
    row({ userId: "alice", pageId: "page-A", status: "PUBLISHED", pinnedAt: null });
    await expect(patch("post-1", { pinned: true })).resolves.toBeUndefined();
  });

  test("a page manager cannot edit a member post's words", async () => {
    vi.mocked(canEditContent).mockResolvedValue(false);
    row({ userId: "alice", pageId: "page-A", status: "PUBLISHED" });
    await expect(patch("post-1", { content: "rewritten" })).rejects.toMatchObject({ code: "forbidden" });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  test("switching from the page to yourself on the same page lowers a listed draft", async () => {
    row({ pageId: "page-A", asPageId: "page-A" });
    await patch("post-1", { asPageId: null, showOnAuthorProfile: true });
    expect(tx.post.updateMany).toHaveBeenCalledWith({
      where: { parentPostId: "post-1" },
      data: { asPageId: null, showOnAuthorProfile: true, contentVisibility: "FOLLOWERS_ONLY" },
    });
  });

  test("an event update's placement cannot change", async () => {
    row({ eventId: "e1", contentVisibility: "FOLLOWERS_ONLY" });
    await expect(patch("post-1", { pageId: "public-page" })).rejects.toMatchObject({
      message: expect.stringMatching(/follows what it updates/i),
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  test("the author cannot unpin a page post", async () => {
    vi.mocked(canPostAsPage).mockResolvedValue(false);
    row({ pageId: "page-A", status: "PUBLISHED", pinnedAt: new Date("2026-01-01") });
    await expect(patch("post-1", { pinned: false })).rejects.toMatchObject({ code: "forbidden" });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  test("editing a reply's words does not copy placement", async () => {
    row({ id: "reply-1", pageId: "page-A", parentPostId: "parent-1", status: "PUBLISHED" });
    await patch("reply-1", { content: "edited" });
    expect(tx.post.updateMany).toHaveBeenCalledWith({
      where: { id: "reply-1" },
      data: { content: "edited" },
    });
    expect(tx.post.updateMany).not.toHaveBeenCalledWith(expect.objectContaining({
      where: { parentPostId: "reply-1" },
    }));
  });

  test("a post the viewer can't see is not found", async () => {
    vi.mocked(prisma.post.findFirst).mockResolvedValue(null);
    await expect(patch("hidden", { content: "x" })).rejects.toMatchObject({ code: "not_found" });
  });
});
