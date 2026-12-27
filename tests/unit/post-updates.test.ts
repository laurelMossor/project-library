/**
 * getUpdates for a post parent. The event parent is event-updates.test.ts.
 * Who sees which update is the database matrix.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";
import { makeViewer } from "../helpers/viewer";

vi.mock("@/lib/utils/server/prisma", () => ({
  prisma: {
    event: { findFirst: vi.fn(), findUnique: vi.fn() },
    post: { findFirst: vi.fn(), findMany: vi.fn() },
  },
}));
vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));
vi.mock("@/lib/utils/server/permission", async (importOriginal) => ({
  eventAuthority: (await importOriginal<typeof import("@/lib/utils/server/permission")>()).eventAuthority,
  contentAuthority: (await importOriginal<typeof import("@/lib/utils/server/permission")>()).contentAuthority,
  canEditContent: vi.fn(),
  canModerateContent: vi.fn(),
  canPostAsPage: vi.fn(),
  getActingRole: vi.fn(),
  getPageRoles: vi.fn(async () => []),
  getManagedPageIds: vi.fn(async () => []),
  canManagePage: vi.fn(),
}));
vi.mock("@/lib/utils/server/image-attachment", () => ({
  getImagesForTargetsBatch: vi.fn().mockResolvedValue(new Map()),
  getImagesForTarget: vi.fn(),
  deleteAllAttachmentsForTarget: vi.fn(),
}));

import { createPost, getUpdates } from "@/lib/utils/server/post";
import { prisma } from "@/lib/utils/server/prisma";
import { canEditContent } from "@/lib/utils/server/permission";
import { whereVisibleTo } from "@/lib/utils/server/visibility";

const owner = makeViewer({ userId: "owner-1" });
const stranger = makeViewer({ userId: "viewer-9" });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.post.findMany).mockResolvedValue([] as never);
});

describe("createPost on an event", () => {
  // A co-host's permission is found by the event id (`eventAuthority`).
  test("asks about the event's hosts by its id", async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue({
      id: "ev1", userId: "host-1", asPageId: null, pageId: null,
      contentVisibility: "LISTED", status: "PUBLISHED", cancelledAt: null,
    } as never);
    vi.mocked(canEditContent).mockResolvedValue(false);

    await expect(createPost("cohost-1", { eventId: "ev1", content: "Doors at 7" } as never)).rejects.toThrow();
    expect(canEditContent).toHaveBeenCalledWith("cohost-1", expect.objectContaining({ eventId: "ev1", userId: "host-1" }));
  });
});

describe("getUpdates for a post", () => {
  test("a parent that can't be opened → null", async () => {
    vi.mocked(prisma.post.findFirst).mockResolvedValue(null);
    expect(await getUpdates({ type: "POST", id: "p1" }, stranger)).toBeNull();
    expect(prisma.post.findMany).not.toHaveBeenCalled();
  });

  test("a visible parent → updates use the same rule, including an unlisted parent", async () => {
    vi.mocked(prisma.post.findFirst).mockResolvedValue({ id: "p1" } as never);
    await getUpdates({ type: "POST", id: "p1" }, owner);
    expect(vi.mocked(prisma.post.findMany).mock.calls[0][0]?.where).toEqual(
      whereVisibleTo(owner, { parentPostId: "p1" }),
    );
  });
});
