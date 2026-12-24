/**
 * requireViewable* asks the database with the one visibility rule.
 * Who that rule lets through is tests/db/visibility-matrix.test.ts.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";
import { makeViewer } from "../helpers/viewer";

vi.mock("@/lib/utils/server/prisma", () => ({
  prisma: {
    event: { findFirst: vi.fn() },
    post: { findFirst: vi.fn() },
  },
}));
vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));
vi.mock("@/lib/utils/server/permission", () => ({
  canPostAsPage: vi.fn(async () => false),
  getActingRole: vi.fn(),
  getPageRoles: vi.fn(async () => []),
  getManagedPageIds: vi.fn(async () => []),
  canManagePage: vi.fn(async () => false),
}));

import { requireViewableEvent, requireViewablePost, whereVisibleTo } from "@/lib/utils/server/visibility";
import { prisma } from "@/lib/utils/server/prisma";

const viewer = makeViewer({ userId: "owner-1" });

beforeEach(() => vi.clearAllMocks());

describe("requireViewableEvent", () => {
  test("missing or not visible → null", async () => {
    vi.mocked(prisma.event.findFirst).mockResolvedValue(null);
    expect(await requireViewableEvent("e1", viewer)).toBeNull();
  });

  test("the query is the rule beside the id", async () => {
    vi.mocked(prisma.event.findFirst).mockResolvedValue({ id: "e1" } as never);
    await requireViewableEvent("e1", viewer);
    expect(vi.mocked(prisma.event.findFirst).mock.calls[0][0]?.where).toEqual(whereVisibleTo(viewer, { id: "e1" }, "event"));
  });
});

describe("requireViewablePost", () => {
  test("missing or not visible → null", async () => {
    vi.mocked(prisma.post.findFirst).mockResolvedValue(null);
    expect(await requireViewablePost("p1", viewer)).toBeNull();
  });

  test("the query is the rule beside the id", async () => {
    vi.mocked(prisma.post.findFirst).mockResolvedValue({ id: "p1" } as never);
    await requireViewablePost("p1", viewer);
    expect(vi.mocked(prisma.post.findFirst).mock.calls[0][0]?.where).toEqual(whereVisibleTo(viewer, { id: "p1" }));
  });
});
