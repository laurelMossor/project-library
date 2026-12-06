/**
 * getUpdates returns null when the parent can't be opened, and otherwise asks for the
 * updates with the same rule. Who sees which row is the database matrix.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";
import { makeViewer } from "../helpers/viewer";

vi.mock("@/lib/utils/server/prisma", () => ({
  prisma: {
    event: { findFirst: vi.fn() },
    post: { findFirst: vi.fn(), findMany: vi.fn() },
  },
}));
vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));
vi.mock("@/lib/utils/server/permission", () => ({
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

import { getUpdates } from "@/lib/utils/server/post";
import { prisma } from "@/lib/utils/server/prisma";
import { whereVisibleTo } from "@/lib/utils/server/visibility";

const owner = makeViewer({ userId: "owner-1" });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.post.findMany).mockResolvedValue([] as never);
});

describe("getUpdates", () => {
  test("a parent that can't be opened → null, and the updates are not read", async () => {
    vi.mocked(prisma.event.findFirst).mockResolvedValue(null);
    expect(await getUpdates({ type: "EVENT", id: "e1" }, owner)).toBeNull();
    expect(prisma.post.findMany).not.toHaveBeenCalled();
  });

  test("a visible parent → the updates use the same rule", async () => {
    vi.mocked(prisma.post.findFirst).mockResolvedValue({ id: "p1" } as never);
    await getUpdates({ type: "POST", id: "p1" }, owner);
    expect(vi.mocked(prisma.post.findMany).mock.calls[0][0]?.where).toEqual(
      whereVisibleTo(owner, { parentPostId: "p1" }),
    );
  });
});
