/**
 * Opening a post or event is a literal. Every other surface is checked against that answer.
 * Drafts open for whoever may edit them, at any visibility (§5.5).
 */
import { beforeAll, describe, expect, test, vi } from "vitest";
import { resetDatabase } from "../helpers/reset-db";
import { seedVisibilityMatrix, type MatrixItem, type VisibilityWorld } from "./fixtures";
import { UNAUTHED_VIEWER, viewerFor, viewerKey, type ViewerContext } from "@/lib/utils/server/visibility";
import {
  bellTitles,
  commentVoices,
  exploreIds,
  opens,
  pageCollection,
  profileCollection,
  told,
  updatesOf,
} from "./surfaces";

vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));

const NAMES = ["unauthed", "stranger", "follower", "pageFollower", "member", "author", "editor", "editorAsPage", "editorAsOther", "removed", "host"] as const;
type ViewerName = (typeof NAMES)[number];
const EVERYONE: ViewerName[] = [...NAMES];
const PAGE_EDGE: ViewerName[] = ["pageFollower", "member", "author", "editor", "editorAsPage"];

/** The followers and members of where it's posted: Followers only's audience, and Explore's for Unlisted and Followers only. */
function followersAndMembersOf(item: MatrixItem): ViewerName[] {
  return item.pageId ? [...PAGE_EDGE] : ["follower", "author"];
}

function expectedOpeners(item: MatrixItem): ViewerName[] {
  let names: ViewerName[];
  if (item.status === "DRAFT") {
    if (item.asPageId) names = ["editor", "editorAsPage"];
    else if (item.placement === "removed") names = ["removed"];
    else names = ["author"];
  } else if (item.visibility !== "FOLLOWERS_ONLY") {
    names = [...EVERYONE];
  } else {
    names = followersAndMembersOf(item);
  }
  if (item.id === world.updateParentId || item.eventId === world.updateParentId) {
    names = [...new Set<ViewerName>([...names, "host"])];
  }
  return names;
}

let world: VisibilityWorld;
const viewers: Record<ViewerName, ViewerContext> = {
  unauthed: UNAUTHED_VIEWER,
  stranger: UNAUTHED_VIEWER,
  follower: UNAUTHED_VIEWER,
  pageFollower: UNAUTHED_VIEWER,
  member: UNAUTHED_VIEWER,
  author: UNAUTHED_VIEWER,
  editor: UNAUTHED_VIEWER,
  editorAsPage: UNAUTHED_VIEWER,
  editorAsOther: UNAUTHED_VIEWER,
  removed: UNAUTHED_VIEWER,
  host: UNAUTHED_VIEWER,
};
/** Who actually opened each item. Surfaces are checked against this, after it matches the literals. */
const opened = new Map<string, Set<ViewerName>>();

beforeAll(async () => {
  await resetDatabase(process.env.DATABASE_URL!);
  world = await seedVisibilityMatrix();
  const ids = world.users;
  viewers.stranger = await viewerFor(ids.stranger.id, null);
  viewers.follower = await viewerFor(ids.follower.id, null);
  viewers.pageFollower = await viewerFor(ids.pageFollower.id, null);
  viewers.member = await viewerFor(ids.member.id, null);
  viewers.author = await viewerFor(ids.author.id, null);
  viewers.editor = await viewerFor(ids.editor.id, null);
  viewers.editorAsPage = await viewerFor(ids.editor.id, world.pages.page.id);
  viewers.editorAsOther = await viewerFor(ids.editor.id, world.pages.other.id);
  viewers.removed = await viewerFor(ids.removed.id, null);
  viewers.host = await viewerFor(ids.host.id, null);

  for (const item of world.items) {
    const who = new Set<ViewerName>();
    for (const name of NAMES) {
      if (await opens(viewers[name], item)) who.add(name);
    }
    opened.set(item.id, who);
  }
}, 60_000);

function sorted(ids: Iterable<string>): string[] {
  return [...ids].sort();
}

function belongs(item: MatrixItem, profile: { type: "USER" | "PAGE"; id: string }, viewer: ViewerName): boolean {
  if (item.parentPostId || item.eventId) return false;
  if (profile.type === "PAGE") return item.pageId === profile.id;
  if (item.userId !== profile.id) return false;
  if (!item.pageId) return true;
  if (item.asPageId || !item.showOnAuthorProfile) return false;
  const page = Object.values(world.pages).find((row) => row.id === item.pageId);
  if (page?.profileVisibility === "PUBLIC") return true;
  return viewers[viewer].memberPageIds.includes(item.pageId);
}

describe("opening", () => {
  test("each item opens for the literal set of viewers", () => {
    for (const item of world.items) {
      expect([...opened.get(item.id)!].sort(), item.title).toEqual([...expectedOpeners(item)].sort());
    }
  });
});

describe("collections", () => {
  test("a page collection is what opens and belongs there", async () => {
    for (const name of NAMES) {
      const actual = await pageCollection(world.pages.page.id, viewers[name]);
      const expected = world.items
        .filter((item) => belongs(item, { type: "PAGE", id: world.pages.page.id }, name) && opened.get(item.id)!.has(name))
        .map((item) => item.id);
      expect(actual, name).toEqual(sorted(expected));
    }
  });

  test("a profile collection is what opens and belongs there", async () => {
    for (const profileId of [world.users.author.id, world.users.removed.id]) {
      for (const name of NAMES) {
        const actual = await profileCollection(profileId, viewers[name]);
        const expected = world.items
          .filter((item) => belongs(item, { type: "USER", id: profileId }, name) && opened.get(item.id)!.has(name))
          .map((item) => item.id);
        expect(actual, `${profileId} ${name}`).toEqual(sorted(expected));
      }
    }
  });

  test("a draft on a private page stays off the author's profile", async () => {
    const draft = world.items.find((item) => item.placement === "lockedDraft")!;
    const onAuthor = await profileCollection(world.users.author.id, viewers.author);
    const onPage = await pageCollection(world.pages.locked.id, viewers.author);
    expect(onAuthor).not.toContain(draft.id);
    expect(onPage).toContain(draft.id);
  });
});

/**
 * Who finds it on Explore: a published top-level item, Listed for everyone, Unlisted and Followers
 * only for the followers and members of where it's posted, Invite only for no one. Hosting adds nothing.
 */
function expectedOnExplore(item: MatrixItem): ViewerName[] {
  if (item.status !== "PUBLISHED" || item.parentPostId || item.eventId) return [];
  if (item.visibility === "LISTED") return [...EVERYONE];
  if (item.visibility === "INVITE_ONLY") return [];
  return followersAndMembersOf(item);
}

describe("explore", () => {
  test.each(NAMES)("explore for %s goes by where each item is posted", async (name) => {
    const expected = (kind: MatrixItem["kind"]) => world.items
      .filter((item) => item.kind === kind && expectedOnExplore(item).includes(name))
      .map((item) => item.id);
    const explore = await exploreIds(viewers[name]);
    expect(explore.posts).toEqual(sorted(expected("post")));
    expect(explore.events).toEqual(sorted(expected("event")));
  });

  test("a draft is never on Explore, even for its author", async () => {
    const drafts = world.items.filter((item) => item.status === "DRAFT").map((item) => item.id);
    const explore = await exploreIds(viewers.author);
    expect([...explore.posts, ...explore.events].filter((id) => drafts.includes(id))).toEqual([]);
  });
});

describe("who is told, comment voices, and bell titles", () => {
  const recipients = () => NAMES.filter((name) => name !== "unauthed").map((name) => ({
    name,
    userId: name === "editorAsPage" || name === "editorAsOther" ? world.users.editor.id : world.users[name as Exclude<ViewerName, "unauthed" | "editorAsPage" | "editorAsOther">].id,
    contextPageId: name === "editorAsPage" ? world.pages.page.id : name === "editorAsOther" ? world.pages.other.id : null,
    key: viewerKey(
      name === "editorAsPage" || name === "editorAsOther" ? world.users.editor.id : world.users[name as Exclude<ViewerName, "unauthed" | "editorAsPage" | "editorAsOther">].id,
      name === "editorAsPage" ? world.pages.page.id : name === "editorAsOther" ? world.pages.other.id : null,
    ),
  }));

  test("who's told is who can open it", async () => {
    const people = recipients();
    for (const item of world.items) {
      const keys = await told(item, people);
      const expected = new Set(people.filter((person) => opened.get(item.id)!.has(person.name)).map((person) => person.key));
      expect(keys, item.title).toEqual(expected);
    }
  });

  test("comment voices are the editor's profiles that can open it", async () => {
    for (const item of world.items) {
      const voices = await commentVoices(world.users.editor.id, item);
      const expected: (string | null)[] = [];
      if (opened.get(item.id)!.has("editor")) expected.push(null);
      if (opened.get(item.id)!.has("editorAsPage")) expected.push(world.pages.page.id);
      if (opened.get(item.id)!.has("editorAsOther")) expected.push(world.pages.other.id);
      expect(voices, item.title).toEqual(expected);
    }
  });

  test("a bell title is present only when the viewer can open the item", async () => {
    for (const name of NAMES) {
      const titles = await bellTitles(viewers[name], world.items);
      for (const item of world.items) {
        const title = titles.get(item.id) ?? null;
        expect(title, `${name} ${item.title}`).toBe(opened.get(item.id)!.has(name) ? item.title : null);
      }
    }
  });
});

describe("updates of a parent", () => {
  test("null when the parent can't be opened, otherwise the updates that open", async () => {
    const parents = [
      { type: "POST" as const, id: world.replyParentId },
      { type: "EVENT" as const, id: world.updateParentId },
    ];
    for (const parent of parents) {
      const children = world.items.filter((item) => item.parentPostId === parent.id || item.eventId === parent.id);
      for (const name of NAMES) {
        const rows = await updatesOf(parent, viewers[name]);
        const parentItem = world.items.find((item) => item.id === parent.id)!;
        if (!opened.get(parentItem.id)!.has(name)) {
          expect(rows, `${parent.type} ${name}`).toBeNull();
        } else {
          const expected = children.filter((item) => opened.get(item.id)!.has(name)).map((item) => item.id);
          expect(rows, `${parent.type} ${name}`).toEqual(sorted(expected));
        }
      }
    }
  });
});

// Rule 10: an RSVP keeps the event. Runs last: it adds rows the literal matrix above doesn't know.
describe("an RSVP keeps a Followers-only event", () => {
  let eventId: string;
  let updateId: string;
  let guestRsvpId: string;
  const event = (): MatrixItem => ({ ...world.items.find((item) => item.kind === "event")!, id: eventId, kind: "event", pageId: null, asPageId: null });

  beforeAll(async () => {
    const { prisma } = await import("@/lib/utils/server/prisma");
    const row = await prisma.event.create({
      data: {
        userId: world.users.author.id, title: "Narrowed", content: "Narrowed", status: "PUBLISHED",
        contentVisibility: "FOLLOWERS_ONLY", eventDateTime: new Date("2099-06-01T18:00:00Z"), location: "Portland",
      },
      select: { id: true },
    });
    eventId = row.id;
    // The editor isn't one of the author's followers, so only their RSVP lets them in.
    await prisma.rsvp.create({ data: { eventId, name: "Ed", email: "ed@rsvp.test", status: "MAYBE", userId: world.users.editor.id } });
    guestRsvpId = (await prisma.rsvp.create({
      data: { eventId, name: "Ana", email: "ana@guest.test", status: "GOING", userId: null },
      select: { id: true },
    })).id;
    updateId = (await prisma.post.create({
      data: { userId: world.users.author.id, eventId, content: "Doors at 7", status: "PUBLISHED", contentVisibility: "FOLLOWERS_ONLY" },
      select: { id: true },
    })).id;
  });

  test("a member who RSVPed opens it and its update, and is told", async () => {
    expect(await opens(viewers.editor, event())).toBe(true);
    expect(await opens(viewers.editor, { ...event(), id: updateId, kind: "post", eventId })).toBe(true);
    const key = viewerKey(world.users.editor.id, null);
    expect(await told(event(), [{ userId: world.users.editor.id, contextPageId: null, key }])).toEqual(new Set([key]));
  });

  test("it never lists for them", async () => {
    expect(await profileCollection(world.users.author.id, viewers.editor)).not.toContain(eventId);
    expect((await exploreIds()).events).not.toContain(eventId);
  });

  test("acting as a page, the same person can't open it", async () => {
    expect(await opens(viewers.editorAsPage, event())).toBe(false);
    expect(await opens(viewers.editorAsOther, event())).toBe(false);
  });

  test("a guest with the RSVP cookie opens it; a stranger doesn't", async () => {
    expect(await opens({ ...UNAUTHED_VIEWER, guestRsvpIds: [guestRsvpId] }, event())).toBe(true);
    expect(await opens(UNAUTHED_VIEWER, event())).toBe(false);
    expect(await opens(viewers.stranger, event())).toBe(false);
  });
});

/** A bare item for `opens`: only id and kind decide which gate runs. */
const itemOf = (id: string, kind: "post" | "event"): MatrixItem => ({ ...world.items[0], id, kind });

// §5.1–5.3, 5.7. Runs after the literal matrix: it adds rows the matrix doesn't know.
describe("an invite-only event on a page", () => {
  let eventId: string;
  let draftId: string;
  let linkedInviteId: string;
  let cancelledInviteId: string;
  let author: ViewerContext;
  const event = () => itemOf(eventId, "event");

  beforeAll(async () => {
    const { prisma } = await import("@/lib/utils/server/prisma");
    const base = {
      userId: world.users.author.id, pageId: world.pages.page.id, asPageId: null, title: "Secret supper", content: "Shh",
      contentVisibility: "INVITE_ONLY" as const, eventDateTime: new Date("2099-06-01T18:00:00Z"), location: "Portland",
    };
    eventId = (await prisma.event.create({ data: { ...base, status: "PUBLISHED" }, select: { id: true } })).id;
    draftId = (await prisma.event.create({ data: { ...base, status: "DRAFT" }, select: { id: true } })).id;
    await prisma.permission.create({ data: { userId: world.users.author.id, resourceId: eventId, resourceType: "EVENT", role: "HOST" } });
    author = await viewerFor(world.users.author.id, null);
    const by = world.users.author.id;
    await prisma.eventInvite.createMany({
      data: [
        // By profile: the stranger, who has no tie to the page.
        { eventId, userId: world.users.stranger.id, invitedByUserId: by, notifiedAt: new Date() },
        // By address, claimed by the follower's account.
        { eventId, email: "follower-alt@invite.test", claimedUserId: world.users.follower.id, invitedByUserId: by, notifiedAt: new Date() },
      ],
    });
    linkedInviteId = (await prisma.eventInvite.create({
      data: { eventId, email: "guest@invite.test", invitedByUserId: by, notifiedAt: new Date() }, select: { id: true },
    })).id;
    cancelledInviteId = (await prisma.eventInvite.create({
      data: { eventId, userId: world.users.removed.id, invitedByUserId: by, notifiedAt: new Date(), cancelledAt: new Date() },
      select: { id: true },
    })).id;
  });

  test("it opens for its host, the page's admins and editors, and live invitees — no one else", async () => {
    const who = new Set<string>();
    const named: Record<string, ViewerContext> = { ...viewers, author };
    for (const [name, viewer] of Object.entries(named)) {
      if (await opens(viewer, event())) who.add(name);
    }
    // stranger: by profile. follower: by claimed address. editor/editorAsPage: the page's managers.
    // member and pageFollower are on the page, but Invite only doesn't reach them. removed: cancelled.
    expect([...who].sort()).toEqual(["author", "editor", "editorAsPage", "follower", "stranger"]);
  });

  test("signed out, the signed link's live invite opens it; a cancelled one doesn't", async () => {
    expect(await opens({ ...UNAUTHED_VIEWER, linkedInviteIds: [linkedInviteId] }, event())).toBe(true);
    expect(await opens({ ...UNAUTHED_VIEWER, linkedInviteIds: [cancelledInviteId] }, event())).toBe(false);
    // A link works signed in too, for someone whose account is under another address.
    expect(await opens({ ...viewers.member, linkedInviteIds: [linkedInviteId] }, event())).toBe(true);
  });

  test("it lists on the page for its admins and editors, never for an invitee", async () => {
    expect(await pageCollection(world.pages.page.id, viewers.editor)).toContain(eventId);
    expect(await pageCollection(world.pages.page.id, viewers.stranger)).not.toContain(eventId);
    expect(await pageCollection(world.pages.page.id, viewers.member)).not.toContain(eventId);
    expect((await exploreIds()).events).not.toContain(eventId);
  });

  test("who's told is invitees, never a plain member of the page", async () => {
    const recipients = [world.users.stranger.id, world.users.member.id, world.users.removed.id].map((userId) => ({
      userId, contextPageId: null, key: viewerKey(userId, null),
    }));
    expect(await told(event(), recipients)).toEqual(new Set([viewerKey(world.users.stranger.id, null)]));
  });

  test("anyone who can't open it gets the locked stub, attribution only; a draft gets none", async () => {
    const { getLockedEventStub } = await import("@/lib/utils/server/visibility");
    const stub = await getLockedEventStub(eventId);
    expect(stub).toEqual({
      visibility: "INVITE_ONLY",
      hostedBy: { type: "USER", id: world.users.author.id, handle: "author", name: "author" },
      postedOn: { type: "PAGE", handle: "page" },
    });
    expect(JSON.stringify(stub)).not.toContain("Secret supper");
    expect(await getLockedEventStub(draftId)).toBeNull();
  });
});

// §5.5: an update reaches exactly its event's audience, whoever wrote it.
describe("updates on someone's Followers-only event", () => {
  let eventId: string;
  let cohostUpdateId: string;
  let tombstoneId: string;

  beforeAll(async () => {
    const { prisma } = await import("@/lib/utils/server/prisma");
    eventId = (await prisma.event.create({
      data: {
        userId: world.users.author.id, title: "Followers night", content: "Followers only", status: "PUBLISHED",
        contentVisibility: "FOLLOWERS_ONLY", eventDateTime: new Date("2099-07-01T18:00:00Z"), location: "Portland",
      },
      select: { id: true },
    })).id;
    const update = { eventId, status: "PUBLISHED" as const, contentVisibility: "FOLLOWERS_ONLY" as const };
    cohostUpdateId = (await prisma.post.create({ data: { ...update, userId: world.users.member.id, content: "From the co-host" }, select: { id: true } })).id;
    tombstoneId = (await prisma.post.create({ data: { ...update, userId: null, deletedAs: "USER", content: "" }, select: { id: true } })).id;
    // The host-user follows the co-host but not the event's owner.
    await prisma.follow.create({ data: { followerId: world.users.host.id, followingUserId: world.users.member.id } });
    // The stranger doesn't follow anyone, but is invited.
    await prisma.eventInvite.create({ data: { eventId, userId: world.users.stranger.id, invitedByUserId: world.users.author.id, notifiedAt: new Date() } });
  });

  test("the owner's follower sees a co-host's update and a tombstone", async () => {
    expect(await opens(viewers.follower, itemOf(cohostUpdateId, "post"))).toBe(true);
    expect(await opens(viewers.follower, itemOf(tombstoneId, "post"))).toBe(true);
  });

  test("a follower of the co-host who doesn't follow the owner sees neither", async () => {
    expect(await opens(viewers.host, itemOf(eventId, "event"))).toBe(false);
    expect(await opens(viewers.host, itemOf(cohostUpdateId, "post"))).toBe(false);
    expect(await opens(viewers.host, itemOf(tombstoneId, "post"))).toBe(false);
  });

  test("an invited non-follower opens the event and its updates", async () => {
    expect(await opens(viewers.stranger, itemOf(eventId, "event"))).toBe(true);
    expect(await opens(viewers.stranger, itemOf(cohostUpdateId, "post"))).toBe(true);
    expect(await opens(viewers.unauthed, itemOf(cohostUpdateId, "post"))).toBe(false);
  });
});
