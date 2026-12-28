/**
 * Unit tests for createPost — the single guarded post-write path. Verifies the invariants
 * enforced at the choke point (INV-1/2/3/8): event-update XOR reply, one-level nesting,
 * page-post permission, and a reply adopting its parent's pageId regardless of client input.
 * Prisma, permission, and visibility are mocked.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/utils/server/prisma", () => ({
  prisma: {
    post: { findUnique: vi.fn(), create: vi.fn() },
    event: { findUnique: vi.fn() },
    user: { findUnique: vi.fn() },
    page: { findUnique: vi.fn() },
  },
}));
// The real visibility module loads the session (and through it next-auth) at import.
vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));
vi.mock("@/lib/utils/server/visibility", async (importOriginal) => ({
  // The real read, over the mocked prisma above.
  profileSettings: (await importOriginal<typeof import("@/lib/utils/server/visibility")>()).profileSettings,
  collectionOf: vi.fn(),
  requireViewableEvent: vi.fn(),
  requireViewablePost: vi.fn(),
  whereVisibleTo: vi.fn(),
  isContentOwner: vi.fn(),
}));
vi.mock("@/lib/utils/server/permission", async (importOriginal) => ({
  eventAuthority: (await importOriginal<typeof import("@/lib/utils/server/permission")>()).eventAuthority,
  contentAuthority: (await importOriginal<typeof import("@/lib/utils/server/permission")>()).contentAuthority,
  canPostAsPage: vi.fn(),
  getUserPermission: vi.fn(),
  canEditContent: vi.fn().mockResolvedValue(true),
}));

import { createPost, PostForbiddenError, PostInputError } from "@/lib/utils/server/post";
import { prisma } from "@/lib/utils/server/prisma";
import { canEditContent, canPostAsPage, getUserPermission } from "@/lib/utils/server/permission";

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.post.create).mockResolvedValue({ id: "new-post" } as never);
  vi.mocked(canPostAsPage).mockResolvedValue(true as never);
  vi.mocked(canEditContent).mockResolvedValue(true);
  vi.mocked(getUserPermission).mockResolvedValue("MEMBER" as never);
  vi.mocked(prisma.user.findUnique).mockResolvedValue({ contentVisibility: "LISTED" } as never);
  vi.mocked(prisma.page.findUnique).mockResolvedValue({ contentVisibility: "FOLLOWERS_ONLY", allowMemberPosts: true } as never);
});

describe("createPost guards", () => {
  test("INV-1: rejects a post that is both an event update and a reply", async () => {
    await expect(
      createPost("u1", { content: "x", eventId: "e1", parentPostId: "p1" })
    ).rejects.toThrow(PostInputError);
    expect(prisma.post.create).not.toHaveBeenCalled();
  });

  test("requires non-empty content unless isDraft", async () => {
    await expect(createPost("u1", { content: "   " })).rejects.toThrow(PostInputError);
    // draft may be empty
    await createPost("u1", { content: "", isDraft: true });
    expect(prisma.post.create).toHaveBeenCalledTimes(1);
  });

  test("INV-2: rejects a reply to a post that is already a reply (no nesting)", async () => {
    vi.mocked(prisma.post.findUnique).mockResolvedValue({
      id: "p1", parentPostId: "grandparent", userId: "u1", pageId: null,
    } as never);
    await expect(createPost("u1", { content: "x", parentPostId: "p1" })).rejects.toThrow(
      /one level deep/
    );
  });

  test("INV-8: rejects a page post when the user lacks permission on the page", async () => {
    vi.mocked(canPostAsPage).mockResolvedValue(false as never);
    await expect(createPost("u1", { content: "x", asPageId: "page-9" })).rejects.toThrow(
      /permission/i
    );
    expect(prisma.post.create).not.toHaveBeenCalled();
  });

  test("INV-3: a reply adopts its parent's pageId, ignoring the client-sent pageId", async () => {
    vi.mocked(prisma.post.findUnique).mockResolvedValue({
      id: "p1", parentPostId: null, userId: "u1", pageId: "page-parent",
    } as never);
    await createPost("u1", { content: "x", parentPostId: "p1", pageId: "page-CLIENT-LIE" });
    expect(prisma.post.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ pageId: "page-parent" }) })
    );
  });

  test("a reply derives visibility from its PARENT POST, not the page (matches the cascade)", async () => {
    vi.mocked(prisma.post.findUnique).mockResolvedValue({
      id: "p1", parentPostId: null, userId: "u1", pageId: "page-parent", contentVisibility: "FOLLOWERS_ONLY",
    } as never);
    await createPost("u1", { content: "x", parentPostId: "p1" });
    expect(prisma.post.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ contentVisibility: "FOLLOWERS_ONLY" }) })
    );
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  test("rejects an event update when the caller cannot edit the event", async () => {
    vi.mocked(canEditContent).mockResolvedValue(false);
    vi.mocked(prisma.event.findUnique).mockResolvedValue({
      id: "e1", userId: "someone-else", pageId: null, asPageId: null, status: "PUBLISHED", cancelledAt: null,
    } as never);
    await expect(createPost("u1", { content: "x", eventId: "e1" })).rejects.toMatchObject({
      message: expect.stringMatching(/own events/),
      code: "forbidden",
    });
    expect(canEditContent).toHaveBeenCalledWith("u1", expect.objectContaining({ eventId: "e1", userId: "someone-else" }));
    expect(prisma.post.create).not.toHaveBeenCalled();
  });

  test("a co-host may post an update: edit rights are checked against the event itself", async () => {
    // A co-host isn't the author, so the host row on this event is their only way in.
    vi.mocked(canEditContent).mockImplementation(async (_userId, content) => content.eventId === "e1");
    vi.mocked(prisma.event.findUnique).mockResolvedValue({
      id: "e1", userId: "someone-else", pageId: null, asPageId: null,
      contentVisibility: "LISTED", status: "PUBLISHED", cancelledAt: null,
    } as never);
    await createPost("co-host", { content: "x", eventId: "e1" });
    expect(prisma.post.create).toHaveBeenCalled();
  });

  test("an event update lives where the event does and copies its visibility, ignoring the client page", async () => {
    vi.mocked(canEditContent).mockResolvedValue(true);
    vi.mocked(prisma.event.findUnique).mockResolvedValue({
      id: "e1", userId: "host", pageId: "secret-page", asPageId: null,
      contentVisibility: "FOLLOWERS_ONLY", status: "PUBLISHED", cancelledAt: null,
    } as never);
    await createPost("u1", { content: "x", eventId: "e1", pageId: "public-page", showOnAuthorProfile: true });
    expect(prisma.post.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: "u1",
          pageId: "secret-page",
          asPageId: null,
          showOnAuthorProfile: false,
          contentVisibility: "FOLLOWERS_ONLY",
        }),
      })
    );
  });

  test("an update on an event spoken as a page still speaks as its author (§5.5)", async () => {
    vi.mocked(canEditContent).mockResolvedValue(true);
    vi.mocked(prisma.event.findUnique).mockResolvedValue({
      id: "e1", userId: "creator", pageId: "page-1", asPageId: "page-1",
      contentVisibility: "LISTED", status: "PUBLISHED", cancelledAt: null,
    } as never);
    await createPost("cohost", { content: "x", eventId: "e1", asPageId: "page-1" });
    expect(prisma.post.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ userId: "cohost", pageId: "page-1", asPageId: null }) }),
    );
    expect(canPostAsPage).not.toHaveBeenCalled();
  });

  test("a reply on a page is refused once the author can no longer post there (R8)", async () => {
    vi.mocked(getUserPermission).mockResolvedValue(null as never);
    vi.mocked(prisma.post.findUnique).mockResolvedValue({
      id: "p1", parentPostId: null, userId: "u1", pageId: "page-left", asPageId: null, showOnAuthorProfile: false,
      contentVisibility: "LISTED",
    } as never);
    await expect(createPost("u1", { content: "x", parentPostId: "p1" })).rejects.toBeInstanceOf(PostForbiddenError);
    expect(prisma.post.create).not.toHaveBeenCalled();
  });

  test("a host with no role on the event's page may still post an update (§5.5)", async () => {
    vi.mocked(getUserPermission).mockResolvedValue(null as never);
    vi.mocked(canEditContent).mockResolvedValue(true);
    vi.mocked(prisma.event.findUnique).mockResolvedValue({
      id: "e1", userId: "creator", pageId: "page-1", asPageId: null,
      contentVisibility: "LISTED", status: "PUBLISHED", cancelledAt: null,
    } as never);
    await createPost("outside-host", { content: "x", eventId: "e1" });
    expect(prisma.post.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ userId: "outside-host", pageId: "page-1", asPageId: null }) }),
    );
    expect(getUserPermission).not.toHaveBeenCalled();
  });

  test("refuses an update on a draft event", async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue({
      id: "e1", userId: "u1", pageId: null, asPageId: null, status: "DRAFT", cancelledAt: null,
    } as never);
    await expect(createPost("u1", { content: "x", eventId: "e1" })).rejects.toThrow(/published event/);
    expect(prisma.post.create).not.toHaveBeenCalled();
  });

  test("refuses an update on a cancelled event (§5.9)", async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue({
      id: "e1", userId: "u1", pageId: null, asPageId: null, status: "PUBLISHED", cancelledAt: new Date(),
    } as never);
    await expect(createPost("u1", { content: "x", eventId: "e1" })).rejects.toThrow(/cancelled/);
    expect(prisma.post.create).not.toHaveBeenCalled();
  });

  test("refuses a reply to an event update", async () => {
    vi.mocked(prisma.post.findUnique).mockResolvedValue({
      id: "u1", parentPostId: null, eventId: "e1", userId: "u1", pageId: null,
    } as never);
    await expect(createPost("u1", { content: "x", parentPostId: "u1" })).rejects.toThrow(/event update/);
  });

  test("an event update is born published", async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue({
      id: "e1", userId: "host", pageId: null, asPageId: null,
      contentVisibility: "LISTED", status: "PUBLISHED", cancelledAt: null,
    } as never);
    await createPost("u1", { content: "x", eventId: "e1" });
    expect(prisma.post.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "PUBLISHED" }) }),
    );
  });

  test("an event update past the content limit is refused, like any post", async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue({
      id: "e1", userId: "host", pageId: null, asPageId: null,
      contentVisibility: "LISTED", status: "PUBLISHED", cancelledAt: null,
    } as never);
    await expect(createPost("u1", { content: "x".repeat(10_001), eventId: "e1" })).rejects.toThrow(PostInputError);
    expect(prisma.post.create).not.toHaveBeenCalled();
  });

  test("an empty event update is refused before the event is read", async () => {
    await expect(createPost("u1", { content: "   ", eventId: "e1" })).rejects.toThrow("Post content cannot be empty");
    expect(prisma.event.findUnique).not.toHaveBeenCalled();
  });

  test("tags are stored trimmed, blanks dropped", async () => {
    await createPost("u1", { content: "hello", tags: [" zines ", "  "] });
    expect(prisma.post.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ tags: ["zines"] }) }),
    );
  });

  test("a standalone post writes the client pageId null and derived visibility", async () => {
    await createPost("u1", { content: "hello" });
    expect(prisma.post.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ pageId: null, contentVisibility: "LISTED" }),
      })
    );
  });
});
