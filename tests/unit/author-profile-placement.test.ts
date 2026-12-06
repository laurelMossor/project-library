/**
 * A member post on its author's profile is never wider than on its page.
 * The follow check is in the query, not a list of page ids loaded first.
 */
import { describe, test, expect, vi } from "vitest";
import { makeViewer } from "../helpers/viewer";
import { collectionOf } from "@/lib/utils/server/visibility";

vi.mock("@/lib/utils/server/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));

describe("collectionOf — a user's posts", () => {
  test("a public page's member post can show; a private page needs a relationship", () => {
    const viewer = makeViewer({ userId: "follower" });
    const where = collectionOf({ type: "USER", id: "author" }, viewer, { parentPostId: null, eventId: null });
    const placement = where.AND[1] as {
      userId: string;
      OR: Array<{ pageId?: null; asPageId?: null; showOnAuthorProfile?: boolean; OR?: unknown[] }>;
    };
    expect(placement.userId).toBe("author");
    expect(placement.OR[0]).toEqual({ pageId: null });
    const onPage = placement.OR[1];
    expect(onPage.asPageId).toBeNull();
    expect(onPage.showOnAuthorProfile).toBe(true);
    expect(onPage.OR).toEqual(expect.arrayContaining([
      { page: { profileVisibility: "PUBLIC" } },
    ]));
  });

  test("membership is a page-id list inside the query, not a follow prefetch", () => {
    const viewer = makeViewer({ userId: "member", roles: [{ pageId: "secret", role: "MEMBER" }] });
    const where = collectionOf({ type: "USER", id: "author" }, viewer, {});
    const placement = where.AND[1] as { OR: Array<{ OR?: Array<{ pageId?: { in: string[] } }> }> };
    const relationship = placement.OR[1].OR![1] as { OR: Array<{ pageId?: { in: string[] } }> };
    expect(relationship.OR).toEqual(expect.arrayContaining([{ pageId: { in: ["secret"] } }]));
  });

  test("acting as a page follows as that page", () => {
    const viewer = makeViewer({ userId: "admin", actingPageId: "page-a" });
    const where = collectionOf({ type: "USER", id: "author" }, viewer, {});
    const placement = where.AND[1] as { OR: Array<{ OR?: unknown[] }> };
    expect(JSON.stringify(placement)).toContain('"followerPageId":"page-a"');
    expect(JSON.stringify(placement)).toContain('"followerId":null');
  });
});
