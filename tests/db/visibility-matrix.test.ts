/**
 * Opening a post or event is a literal. Every other surface is checked against that answer.
 * Drafts open for whoever may edit them, at any visibility (§5.5).
 */
import { beforeAll, describe, expect, test, vi } from "vitest";
import { resetDatabase } from "../helpers/reset-db";
import { seedVisibilityMatrix, type MatrixItem, type VisibilityWorld } from "./fixtures";
import { UNAUTHED_VIEWER, viewerFor, viewerKey, type ViewerContext } from "@/lib/utils/server/visibility";
import {
  apiEventIds,
  apiPostIds,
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

function expectedOpeners(item: MatrixItem): ViewerName[] {
  let names: ViewerName[];
  if (item.status === "DRAFT") {
    if (item.asPageId) names = ["editor", "editorAsPage"];
    else if (item.placement === "removed") names = ["removed"];
    else names = ["author"];
  } else if (item.visibility !== "FOLLOWERS_ONLY") {
    names = [...EVERYONE];
  } else if (!item.pageId) {
    names = ["follower", "author"];
  } else {
    names = [...PAGE_EDGE];
  }
  if (item.id === world.updateParentId || item.eventId === world.updateParentId) {
    names = [...new Set([...names, "host"])];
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

describe("explore and the list routes", () => {
  test("explore is the published listed top-level items", async () => {
    const expectedPosts = world.items
      .filter((item) => item.kind === "post" && item.status === "PUBLISHED" && item.visibility === "LISTED" && !item.parentPostId && !item.eventId)
      .map((item) => item.id);
    const expectedEvents = world.items
      .filter((item) => item.kind === "event" && item.status === "PUBLISHED" && item.visibility === "LISTED")
      .map((item) => item.id);
    const explore = await exploreIds();
    expect(explore.posts).toEqual(sorted(expectedPosts));
    expect(explore.events).toEqual(sorted(expectedEvents));
    expect(await apiPostIds()).toEqual(explore.posts);
    expect(await apiEventIds()).toEqual(explore.events);
  });

  test("GET /api/posts ignores userId and does not return drafts", async () => {
    expect(await apiPostIds(`?userId=${world.users.author.id}`)).toEqual(await apiPostIds());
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
