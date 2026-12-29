/**
 * Profile gates, viewer construction, inheritance, and the explore filters.
 * Who can open a post or event is the database matrix, not a second copy of the rule here.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";
import { ProfileVisibility } from "@prisma/client";
import { makeViewer } from "../helpers/viewer";
import { pageViewer, personalViewer, UNAUTHED_VIEWER } from "@/lib/utils/server/visibility";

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
  canViewProfile,
  resolveProfileAccess,
  profileListWhere,
  viewerFor,
  actingViewer,
  isViewerProfile,
  canManageFromProfile,
  whereVisibleTo,
  collectionOf,
} from "@/lib/utils/server/visibility";
import { publicUserEmbedFields } from "@/lib/utils/server/user";
import { publicPageEmbedFields } from "@/lib/utils/server/fields";
import { prisma } from "@/lib/utils/server/prisma";

const ANON = makeViewer();
const VIEWER = makeViewer({ userId: "viewer-1" });
const MEMBER = makeViewer({ userId: "viewer-1", roles: [{ pageId: "page-1", role: "MEMBER" }] });
const OWNER = makeViewer({ userId: "owner-1" });

const followYes = () => vi.mocked(prisma.follow.findFirst).mockResolvedValue({ id: "f1" } as never);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.follow.findFirst).mockResolvedValue(null as never);
  vi.mocked(prisma.event.findMany).mockResolvedValue([] as never);
  vi.mocked(prisma.post.updateMany).mockResolvedValue({ count: 0 } as never);
  vi.mocked(prisma.event.updateMany).mockResolvedValue({ count: 0 } as never);
});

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

describe("canViewProfile — a user", () => {
  test("PUBLIC → visible to anyone (anon)", async () => {
    expect(await canViewProfile("USER", { id: "owner-1", profileVisibility: ProfileVisibility.PUBLIC }, ANON)).toBe(true);
  });

  test("PRIVATE → not visible to anonymous or a logged-in non-follower", async () => {
    expect(await canViewProfile("USER", { id: "owner-1", profileVisibility: ProfileVisibility.PRIVATE }, ANON)).toBe(false);
    expect(await canViewProfile("USER", { id: "owner-1", profileVisibility: ProfileVisibility.PRIVATE }, VIEWER)).toBe(false);
  });

  test("PRIVATE → visible to a follower and to the user themselves", async () => {
    expect(await canViewProfile("USER", { id: "owner-1", profileVisibility: ProfileVisibility.PRIVATE }, OWNER)).toBe(true);
    followYes();
    expect(await canViewProfile("USER", { id: "owner-1", profileVisibility: ProfileVisibility.PRIVATE }, VIEWER)).toBe(true);
  });

  test("acting as a page uses that page's follow, not the person's", async () => {
    const acting = makeViewer({ userId: "viewer-1", actingPageId: "page-a" });
    expect(await canViewProfile("USER", { id: "owner-1", profileVisibility: ProfileVisibility.PRIVATE }, acting)).toBe(false);
    followYes();
    expect(await canViewProfile("USER", { id: "owner-1", profileVisibility: ProfileVisibility.PRIVATE }, acting)).toBe(true);
    expect(prisma.follow.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ followerId: null, followerPageId: "page-a", followingUserId: "owner-1" }),
    }));
  });

  test("a personal private profile stays locked while acting as a page that does not follow it", async () => {
    const acting = makeViewer({ userId: "owner-1", actingPageId: "page-a" });
    expect(await canViewProfile("USER", { id: "owner-1", profileVisibility: ProfileVisibility.PRIVATE }, acting)).toBe(false);
  });
});

describe("canViewProfile — a page", () => {
  test("PUBLIC → visible to anyone", async () => {
    expect(await canViewProfile("PAGE", { id: "page-1", profileVisibility: ProfileVisibility.PUBLIC }, ANON)).toBe(true);
  });

  test("PRIVATE → visible to a member on their own profile, and to that page while acting as it", async () => {
    const page = { id: "page-1", profileVisibility: ProfileVisibility.PRIVATE };
    expect(await canViewProfile("PAGE", page, MEMBER)).toBe(true);
    expect(await canViewProfile("PAGE", page, makeViewer({ userId: "viewer-1", actingPageId: "page-1" }))).toBe(true);
  });

  test("acting as page A does not open private page B the person belongs to", async () => {
    const actingAsA = makeViewer({ userId: "viewer-1", actingPageId: "page-a" });
    expect(await canViewProfile("PAGE", { id: "page-b", profileVisibility: ProfileVisibility.PRIVATE }, actingAsA)).toBe(false);
    expect(await canViewProfile("PAGE", { id: "page-b", profileVisibility: ProfileVisibility.PRIVATE }, MEMBER)).toBe(false);
    expect(await canViewProfile("PAGE", { id: "page-1", profileVisibility: ProfileVisibility.PRIVATE }, makeViewer({
      userId: "viewer-1",
      roles: [{ pageId: "page-1", role: "MEMBER" }, { pageId: "page-b", role: "MEMBER" }],
    }))).toBe(true);
  });

  test("PRIVATE → not visible to anon / non-member non-follower", async () => {
    expect(await canViewProfile("PAGE", { id: "page-1", profileVisibility: ProfileVisibility.PRIVATE }, ANON)).toBe(false);
    expect(await canViewProfile("PAGE", { id: "page-1", profileVisibility: ProfileVisibility.PRIVATE }, VIEWER)).toBe(false);
  });

  test("PRIVATE → visible to a member, and to a follower (no membership)", async () => {
    expect(await canViewProfile("PAGE", { id: "page-1", profileVisibility: ProfileVisibility.PRIVATE }, MEMBER)).toBe(true);
    followYes();
    expect(await canViewProfile("PAGE", { id: "page-1", profileVisibility: ProfileVisibility.PRIVATE }, VIEWER)).toBe(true);
  });
});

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

describe("the Explore place", () => {
  type Branch = { contentVisibility?: string; OR?: unknown[] };
  const exploreClause = (table: "post" | "event", viewer = UNAUTHED_VIEWER) =>
    collectionOf({ type: "EXPLORE" }, viewer, {}, table).AND[1] as { status: string; cancelledAt?: null; OR: Branch[] };

  test("published, top-level posts, events not cancelled; Listed for everyone and never Invite only", () => {
    const posts = collectionOf({ type: "EXPLORE" }, UNAUTHED_VIEWER, {}, "post");
    expect(posts.AND.at(-1)).toEqual({ parentPostId: null, eventId: null });
    expect(exploreClause("post")).toMatchObject({ status: "PUBLISHED" });
    expect(exploreClause("post")).not.toHaveProperty("cancelledAt");
    expect(exploreClause("event")).toMatchObject({ status: "PUBLISHED", cancelledAt: null });
    for (const table of ["post", "event"] as const) {
      const branches = exploreClause(table).OR;
      expect(branches.find((b) => b.contentVisibility === "LISTED")).toEqual({ contentVisibility: "LISTED" });
      expect(branches.some((b) => b.contentVisibility === "INVITE_ONLY")).toBe(false);
    }
  });

  test("logged out, Unlisted and Followers only match no one", () => {
    const branches = exploreClause("post").OR;
    for (const visibility of ["UNLISTED", "FOLLOWERS_ONLY"]) {
      const branch = branches.find((b) => b.contentVisibility === visibility) as { OR: Array<{ OR: unknown[] }> };
      // The follows-or-belongs clause, for a viewer who follows nothing and belongs nowhere.
      expect(JSON.stringify(branch)).toContain('"pageId":{"in":[]}');
      expect(JSON.stringify(branch)).toContain('"userId":{"in":[]}');
    }
  });

  test("signed in, Unlisted and Followers only go by follows and membership of where it's posted", () => {
    const member = makeViewer({ userId: "me", roles: [{ pageId: "page-1", role: "MEMBER" }] });
    for (const table of ["post", "event"] as const) {
      const branches = exploreClause(table, member).OR;
      for (const visibility of ["UNLISTED", "FOLLOWERS_ONLY"]) {
        const branch = JSON.stringify(branches.find((b) => b.contentVisibility === visibility));
        expect(branch).toContain('"pageId":{"in":["page-1"]}');
        expect(branch).toContain('"userId":{"in":["me"]}');
        expect(branch).toContain('"followers"');
      }
    }
  });

  test("an event collection has no top-level post clause", () => {
    const events = collectionOf({ type: "EXPLORE" }, UNAUTHED_VIEWER, {}, "event");
    expect(events.AND).toHaveLength(3);
  });

  test("whereVisibleTo sits beside the caller's own filter", () => {
    const where = whereVisibleTo(ANON, { id: "post-1" });
    expect(where.AND[0]).toEqual({ id: "post-1" });
    expect(where.AND[1]).toHaveProperty("OR");
  });

  // §5.1: Invite only's audience is the page's admins and editors. Everyone else gets in by
  // hosting, an invite or an RSVP — never by holding the plain link.
  const visibilityClause = (where: { AND: unknown[] }, visibility: string, at = 1) =>
    (where.AND[at] as { OR: Array<{ contentVisibility?: string }> }).OR.find((clause) => clause.contentVisibility === visibility);

  test("invite-only opens and lists for the page's admins and editors, on the event's own page or voice", () => {
    const editor = makeViewer({ userId: "ed", roles: [{ pageId: "page-1", role: "EDITOR" }] });
    const expected = {
      status: "PUBLISHED",
      contentVisibility: "INVITE_ONLY",
      OR: [{ asPageId: { in: ["page-1"] } }, { pageId: { in: ["page-1"] } }],
    };
    expect(visibilityClause(whereVisibleTo(editor, { id: "e1" }, "event"), "INVITE_ONLY")).toEqual(expected);
    expect(visibilityClause(collectionOf({ type: "PAGE", id: "page-1" }, editor, {}, "event"), "INVITE_ONLY", 2)).toEqual(expected);
  });

  test("a plain member and a stranger match no invite-only visibility clause", () => {
    for (const viewer of [ANON, MEMBER]) {
      const clause = visibilityClause(whereVisibleTo(viewer, { id: "e1" }, "event"), "INVITE_ONLY");
      expect(clause).toEqual({ status: "PUBLISHED", contentVisibility: "INVITE_ONLY", OR: [{ asPageId: { in: [] } }, { pageId: { in: [] } }] });
    }
  });

  test("an invite lets its person view by account, claimed address or signed link — only while live — and never shows in a collection", () => {
    const invitee = { ...makeViewer({ userId: "viewer-1" }), linkedInviteIds: ["inv-1"] };
    const invited = {
      status: "PUBLISHED",
      invites: { some: {
        cancelledAt: null,
        OR: [
          { userId: { in: ["viewer-1"] } },
          { claimedUserId: { in: ["viewer-1"] } },
          { id: { in: ["inv-1"] } },
        ],
      } },
    };
    const branches = (where: { AND: unknown[] }, at = 1) => (where.AND[at] as { OR: unknown[] }).OR;
    expect(branches(whereVisibleTo(invitee, { id: "e1" }, "event"))).toContainEqual(invited);
    expect(branches(whereVisibleTo(invitee, { id: "e1" }, "event", "view"))).toContainEqual(invited);
    expect(branches(whereVisibleTo(invitee, { id: "e1" }, "event", "collection"))).not.toContainEqual(invited);
    // An update opens through its event's invite.
    expect(branches(whereVisibleTo(invitee, { id: "p1" }))).toContainEqual({ status: "PUBLISHED", event: { invites: invited.invites } });
  });

  test("signed out, only the signed invite link counts", () => {
    const linked = { ...ANON, linkedInviteIds: ["inv-1"] };
    const branches = (whereVisibleTo(linked, { id: "e1" }, "event").AND[1] as { OR: unknown[] }).OR;
    expect(branches).toContainEqual({ status: "PUBLISHED", invites: { some: { cancelledAt: null, OR: [{ id: { in: ["inv-1"] } }] } } });
    expect(JSON.stringify(whereVisibleTo(ANON, { id: "e1" }, "event"))).not.toContain("invites");
  });

  test("an update's audience is matched on its event, so a co-host's update reaches the event's followers", () => {
    const where = whereVisibleTo(VIEWER, { id: "p1" });
    const followers = visibilityClause(where, "FOLLOWERS_ONLY") as unknown as { OR: Array<Record<string, unknown>> };
    expect(followers.OR).toHaveLength(2);
    expect(followers.OR[0]).toMatchObject({ eventId: null });
    expect(followers.OR[1]).toHaveProperty("event");
    expect(followers.OR[1].event).toEqual(
      Object.fromEntries(Object.entries(followers.OR[0]).filter(([key]) => key !== "eventId")),
    );
  });

  // Rule 10: an RSVP keeps the event — it can be viewed on any visibility, never shown in a collection.
  test("an RSVP lets its person view on any visibility but never shows in a collection", () => {
    const member = makeViewer({ userId: "viewer-1" });
    const rsvped = { status: "PUBLISHED", rsvps: { some: { userId: { in: ["viewer-1"] } } } };
    const branches = (where: { AND: unknown[] }) => (where.AND[1] as { OR: unknown[] }).OR;
    expect(branches(whereVisibleTo(member, { id: "e1" }, "event"))).toContainEqual(rsvped);
    expect(branches(whereVisibleTo(member, { id: "e1" }, "event", "view"))).toContainEqual(rsvped);
    expect(branches(collectionOf({ type: "USER", id: "host-1" }, member, {}, "event") as never)).not.toContainEqual(rsvped);
  });

  test("an update opens through its event's RSVP", () => {
    const member = makeViewer({ userId: "viewer-1" });
    const where = whereVisibleTo(member, { eventId: "e1" }, "post");
    expect((where.AND[1] as { OR: unknown[] }).OR).toContainEqual({
      status: "PUBLISHED",
      event: { rsvps: { some: { userId: { in: ["viewer-1"] } } } },
    });
  });

  test("a guest is recognized by their RSVP cookie id", () => {
    const guest = { ...ANON, guestRsvpIds: ["rsvp-9"] };
    const where = whereVisibleTo(guest, { id: "e1" }, "event");
    expect((where.AND[1] as { OR: unknown[] }).OR).toContainEqual({
      status: "PUBLISHED",
      rsvps: { some: { id: { in: ["rsvp-9"] }, userId: null } },
    });
  });
});

describe("profileListWhere", () => {
  test("search lists every profile", () => {
    expect(profileListWhere("USER", ANON)).toEqual({});
  });
});

describe("resolveProfileAccess", () => {
  test("PUBLIC → FULL for anyone", async () => {
    expect(await resolveProfileAccess("USER", { id: "owner-1", profileVisibility: ProfileVisibility.PUBLIC }, ANON)).toBe("FULL");
    expect(await resolveProfileAccess("PAGE", { id: "page-9", profileVisibility: ProfileVisibility.PUBLIC }, ANON)).toBe("FULL");
  });

  test("PRIVATE, logged-in non-member → LOCKED", async () => {
    expect(await resolveProfileAccess("USER", { id: "owner-1", profileVisibility: ProfileVisibility.PRIVATE }, VIEWER)).toBe("LOCKED");
    expect(await resolveProfileAccess("PAGE", { id: "page-9", profileVisibility: ProfileVisibility.PRIVATE }, VIEWER)).toBe("LOCKED");
  });

  test("PRIVATE, anonymous viewer → LOCKED", async () => {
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

describe("actingViewer — exactly this page, or nothing", () => {
  test("an ADMIN/EDITOR page → that page", async () => {
    vi.mocked(prisma.permission.findUnique).mockResolvedValue({ role: "EDITOR" } as never);
    expect(await actingViewer("viewer-1", "page-a")).toEqual(pageViewer("viewer-1", "page-a"));
  });

  test("no role → null, and it does not fall back to the person", async () => {
    vi.mocked(prisma.permission.findUnique).mockResolvedValue(null);
    expect(await actingViewer("viewer-1", "page-a")).toBeNull();
    expect(prisma.permission.findMany).not.toHaveBeenCalled();
  });
});

describe("viewerFor — the one viewer", () => {
  test("anonymous → no profile", async () => {
    expect(await viewerFor(null, "page-a")).toEqual(UNAUTHED_VIEWER);
  });

  test("an ADMIN/EDITOR page → acting as it; it sees only its own page", async () => {
    vi.mocked(prisma.permission.findUnique).mockResolvedValue({ role: "EDITOR" } as never);
    expect(await viewerFor("viewer-1", "page-a")).toEqual(pageViewer("viewer-1", "page-a"));
    expect(prisma.permission.findMany).not.toHaveBeenCalled();
  });

  test.each([
    ["a MEMBER-only page", { role: "MEMBER" }],
    ["a revoked role, or a page id that was never theirs", null],
  ])("%s → the personal viewer with all of the person's roles", async (_label, row) => {
    vi.mocked(prisma.permission.findUnique).mockResolvedValue(row as never);
    vi.mocked(prisma.permission.findMany).mockImplementation((async (args: { where?: { resourceType?: string } } | undefined) => {
      if (args?.where?.resourceType === "EVENT") return [];
      return [
        { resourceId: "page-a", role: "MEMBER" },
        { resourceId: "page-c", role: "EDITOR" },
      ];
    }) as never);
    expect(await viewerFor("viewer-1", "page-a")).toEqual(personalViewer("viewer-1", [
      { pageId: "page-a", role: "MEMBER" },
      { pageId: "page-c", role: "EDITOR" },
    ]));
  });
});

describe("isViewerProfile / canManageFromProfile", () => {
  const ACTING_A = makeViewer({ userId: "viewer-1", actingPageId: "page-a" });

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
