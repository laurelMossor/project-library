/**
 * A to-page post on its author's profile is never wider than it is on the page.
 * Following the author is not enough to see a private page's member post.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/utils/server/prisma", () => ({
  prisma: { follow: { findMany: vi.fn() }, permission: { findFirst: vi.fn() } },
}));
vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));

import { authorProfilePlacementWhere, canEditPageVoice, draftsOnPageWhere, isContentOwner } from "@/lib/utils/server/visibility";
import { prisma } from "@/lib/utils/server/prisma";
import type { ViewerContext } from "@/lib/utils/server/visibility";

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.follow.findMany).mockResolvedValue([]);
});

describe("authorProfilePlacementWhere", () => {
  test("a follower of the author, not of the page, only gets the public-page branch", async () => {
    const viewer: ViewerContext = { userId: "follower", actingPageId: null, memberPageIds: [] };
    const where = await authorProfilePlacementWhere(viewer) as {
      asPageId: null;
      showOnAuthorProfile: boolean;
      OR: Array<Record<string, unknown>>;
    };
    expect(where.asPageId).toBeNull();
    expect(where.showOnAuthorProfile).toBe(true);
    expect(where.OR).toEqual([
      {
        contentVisibility: { not: "PRIVATE" },
        page: {
          profileVisibility: "PUBLIC",
          contentVisibility: { not: "PRIVATE" },
        },
      },
    ]);
  });

  test("acting as a page queries that page's follows", async () => {
    await authorProfilePlacementWhere({ userId: "admin", actingPageId: "page-a", memberPageIds: ["page-a"] });
    expect(prisma.follow.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ followerId: null, followerPageId: "page-a" }),
    }));
  });

  test("a page member can see that page's member posts on the author's profile", async () => {
    const viewer: ViewerContext = { userId: "member", actingPageId: null, memberPageIds: ["secret"] };
    const where = await authorProfilePlacementWhere(viewer) as { OR: Array<Record<string, unknown>> };
    expect(where.OR).toContainEqual({ pageId: { in: ["secret"] } });
  });
});

// A page's collection lists exactly the drafts the same profile could open. Each case runs the real
// canEditPageVoice (roles mocked at the Prisma seam) and checks the listing against isContentOwner,
// so the two gates can't drift apart.
describe("draftsOnPageWhere agrees with isContentOwner", () => {
  const PAGE = "page-1";
  // laurel edits page-1; mia is a plain member; nobody else holds a role.
  const editors = new Set(["laurel"]);
  const roles = () => vi.mocked(prisma.permission.findFirst).mockImplementation((async (args: { where: { userId: string } }) =>
    editors.has(args.where.userId) ? { role: "EDITOR" } : null) as never);

  type Draft = { label: string; userId: string; asPageId: string | null; status: "DRAFT" | "PUBLISHED" };
  const rows: Draft[] = [
    { label: "a page-voiced draft", userId: "laurel", asPageId: PAGE, status: "DRAFT" },
    { label: "mia's own-voice draft on the page", userId: "mia", asPageId: null, status: "DRAFT" },
    { label: "laurel's own-voice draft on the page", userId: "laurel", asPageId: null, status: "DRAFT" },
    { label: "a published post", userId: "zed", asPageId: null, status: "PUBLISHED" },
  ];

  /** Evaluate the filter's OR clauses against a row (each clause is a set of equalities). */
  const listed = (where: { OR: Record<string, unknown>[] }, row: Draft) =>
    where.OR.some((clause) => Object.entries(clause).every(([k, v]) => (row as Record<string, unknown>)[k] === v));

  const viewers: [string, ViewerContext, string[]][] = [
    ["an editor on their own profile", { userId: "laurel", actingPageId: null, memberPageIds: [PAGE] },
      ["a page-voiced draft", "laurel's own-voice draft on the page", "a published post"]],
    ["a member on their own profile", { userId: "mia", actingPageId: null, memberPageIds: [PAGE] },
      ["mia's own-voice draft on the page", "a published post"]],
    ["the editor acting as the page", { userId: "laurel", actingPageId: PAGE, memberPageIds: [PAGE] },
      ["a page-voiced draft", "a published post"]],
    ["the editor acting as another page", { userId: "laurel", actingPageId: "page-2", memberPageIds: ["page-2"] },
      ["a published post"]],
    ["signed out", { userId: null, actingPageId: null, memberPageIds: [] },
      ["a published post"]],
  ];

  test.each(viewers)("%s", async (_who, viewer, expected) => {
    roles();
    const where = draftsOnPageWhere(PAGE, viewer, await canEditPageVoice(viewer, PAGE)) as { OR: Record<string, unknown>[] };
    const shown = rows.filter((row) => listed(where, row)).map((row) => row.label);
    expect(shown).toEqual(expected);
    for (const row of rows.filter((r) => r.status === "DRAFT")) {
      expect(listed(where, row)).toBe(await isContentOwner(viewer, row));
    }
  });

  test("acting as another page decides without a role lookup", async () => {
    roles();
    expect(await canEditPageVoice({ userId: "laurel", actingPageId: "page-2", memberPageIds: ["page-2"] }, PAGE)).toBe(false);
    expect(prisma.permission.findFirst).not.toHaveBeenCalled();
  });
});
