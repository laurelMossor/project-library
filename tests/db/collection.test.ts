/**
 * One page of a collection (`getCollectionPage`): order, paging by bookmark, filters, pins.
 * Explore is global, so each Explore test narrows it to its own rows with a unique search word.
 * Pages are reached the way a click reaches them: through the URL of a Previous or Next link.
 */
import { beforeAll, describe, expect, test, vi } from "vitest";

vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));
import { prisma } from "@/lib/utils/server/prisma";
import { getCollectionPage } from "@/lib/utils/server/collection";
import { personalViewer, UNAUTHED_VIEWER, viewerFor, type CollectionPlace, type ViewerContext } from "@/lib/utils/server/visibility";
import type { ContentVisibility } from "@prisma/client";
import { filterParamsUrl, parseFilterParams } from "@/lib/utils/collection-filters";
import { encodePosition, type PageLink } from "@/lib/utils/paging";
import type { CollectionItem, CollectionPageData } from "@/lib/types/collection";
import { resetDatabase } from "../helpers/reset-db";

const DAY = 24 * 60 * 60 * 1000;
const EXPLORE: CollectionPlace = { type: "EXPLORE" };
let n = 0;

async function makeUser() {
	n += 1;
	const handle = `coll${n}`;
	return prisma.user.create({
		data: {
			email: `${handle}@example.com`,
			passwordHash: "test",
			handle,
			displayName: handle,
			contentVisibility: "LISTED",
			profileVisibility: "PUBLIC",
			emailVerified: new Date(),
		},
		select: { id: true },
	});
}

async function makePage(adminId: string, memberIds: string[] = []) {
	n += 1;
	const page = await prisma.page.create({
		data: { createdByUserId: adminId, name: `Coll page ${n}`, handle: `collpage${n}`, contentVisibility: "LISTED" },
		select: { id: true },
	});
	await prisma.permission.createMany({
		data: [
			{ userId: adminId, resourceId: page.id, resourceType: "PAGE" as const, role: "ADMIN" as const },
			...memberIds.map((userId) => ({ userId, resourceId: page.id, resourceType: "PAGE" as const, role: "MEMBER" as const })),
		],
	});
	return page;
}

type RowOptions = { title?: string; content?: string; tags?: string[]; createdAt?: Date; pinnedAt?: Date | null };

/** A post, posted by its author on their own profile or, with `onPage`, on a page they belong to. */
async function makePost(userId: string, options: RowOptions & { onPage?: string } = {}) {
	const post = await prisma.post.create({
		data: {
			userId,
			title: options.title ?? "A post",
			content: options.content ?? "Words",
			status: "PUBLISHED",
			contentVisibility: "LISTED",
			tags: options.tags ?? [],
			pinnedAt: options.pinnedAt ?? null,
			...(options.onPage ? { pageId: options.onPage, showOnAuthorProfile: true } : {}),
			...(options.createdAt ? { createdAt: options.createdAt } : {}),
		},
		select: { id: true },
	});
	return post.id;
}

async function makeEvent(userId: string, start: Date, options: RowOptions & { end?: Date; latitude?: number; longitude?: number } = {}) {
	const event = await prisma.event.create({
		data: {
			userId,
			title: options.title ?? "An event",
			content: options.content ?? "Come",
			eventDateTime: start,
			eventEndDateTime: options.end ?? null,
			location: "Hall",
			status: "PUBLISHED",
			contentVisibility: "LISTED",
			tags: options.tags ?? [],
			pinnedAt: options.pinnedAt ?? null,
			latitude: options.latitude ?? null,
			longitude: options.longitude ?? null,
			...(options.createdAt ? { createdAt: options.createdAt } : {}),
		},
		select: { id: true },
	});
	return event.id;
}

const page = (place: CollectionPlace, viewer: ViewerContext, raw: Record<string, string> = {}) =>
	getCollectionPage(place, viewer, parseFilterParams(raw));

const ids = (items: CollectionItem[]) => items.map((item) => item.id);

/** The page a Previous or Next link leads to, read through its URL as a click would. */
async function follow(place: CollectionPlace, viewer: ViewerContext, from: CollectionPageData, link: PageLink | null) {
	if (!link) throw new Error("this page has no such link");
	const url = filterParamsUrl("/c", new URLSearchParams(), { ...from.query, page: link.page, cursor: link.cursor });
	return page(place, viewer, Object.fromEntries(new URL(url, "http://x").searchParams));
}

/** Every page from page 1, by Next. */
async function walkPages(place: CollectionPlace, viewer: ViewerContext, raw: Record<string, string> = {}) {
	const pages = [await page(place, viewer, raw)];
	while (pages[pages.length - 1].next) {
		const last = pages[pages.length - 1];
		pages.push(await follow(place, viewer, last, last.next));
	}
	return pages;
}

/** Every item, page after page. */
const allPages = async (place: CollectionPlace, viewer: ViewerContext, raw: Record<string, string> = {}) =>
	(await walkPages(place, viewer, raw)).flatMap((p) => ids(p.items));

const ago = (days: number) => new Date(Date.now() - days * DAY);
const ahead = (days: number) => new Date(Date.now() + days * DAY);
const HOUR = 1 / 24;

beforeAll(async () => {
	await resetDatabase(process.env.DATABASE_URL!);
});

describe("paging", () => {
	test("13 posts are a page of 12 and a page of 1, with no overlap; Next stops there", async () => {
		const user = await makeUser();
		for (let i = 0; i < 13; i++) await makePost(user.id, { createdAt: ago(13 - i) });
		const place: CollectionPlace = { type: "USER", id: user.id };

		const one = await page(place, UNAUTHED_VIEWER);
		expect(one.items).toHaveLength(12);
		expect(one.query).toMatchObject({ page: 1, cursor: null });
		expect(one.previous).toBeNull();
		const two = await follow(place, UNAUTHED_VIEWER, one, one.next);
		expect(two.query.page).toBe(2);
		expect(two.items).toHaveLength(1);
		expect(ids(one.items)).not.toContain(two.items[0].id);
		expect(two.next).toBeNull();
		expect(two.previous).toEqual({ page: 1, cursor: null });
	});

	test("Previous from page 3 is page 2 again, and Previous from page 2 is page 1 with no bookmark", async () => {
		const user = await makeUser();
		for (let i = 0; i < 30; i++) await makePost(user.id, { createdAt: ago(30 - i) });
		const place: CollectionPlace = { type: "USER", id: user.id };

		const [one, two, three] = await walkPages(place, UNAUTHED_VIEWER);
		expect(three.query.page).toBe(3);
		expect(three.items).toHaveLength(6);
		const back = await follow(place, UNAUTHED_VIEWER, three, three.previous);
		expect(back.query.page).toBe(2);
		expect(back.query.cursor?.direction).toBe("before");
		expect(ids(back.items)).toEqual(ids(two.items));
		expect(back.next).toEqual(two.next);
		expect(back.previous).toEqual({ page: 1, cursor: null });
		expect(ids((await follow(place, UNAUTHED_VIEWER, back, back.previous)).items)).toEqual(ids(one.items));
	});

	test("40 posts made in the same millisecond page with no repeat or gap, both ways", async () => {
		const user = await makeUser();
		const at = ago(1);
		const made: string[] = [];
		for (let i = 0; i < 40; i++) made.push(await makePost(user.id, { createdAt: at }));
		const place: CollectionPlace = { type: "USER", id: user.id };

		const pages = await walkPages(place, UNAUTHED_VIEWER);
		expect(pages.map((p) => p.items.length)).toEqual([12, 12, 12, 4]);
		const shown = pages.flatMap((p) => ids(p.items));
		expect([...shown].sort()).toEqual([...made].sort());
		const back = await follow(place, UNAUTHED_VIEWER, pages[3], pages[3].previous);
		expect(ids(back.items)).toEqual(ids(pages[2].items));
	});

	test("a bookmark on a row deleted since still continues from its place", async () => {
		const user = await makeUser();
		for (let i = 0; i < 20; i++) await makePost(user.id, { createdAt: ago(20 - i) });
		const place: CollectionPlace = { type: "USER", id: user.id };

		const [one, two] = await walkPages(place, UNAUTHED_VIEWER);
		await prisma.post.delete({ where: { id: one.items[11].id } });
		expect(ids((await follow(place, UNAUTHED_VIEWER, one, one.next)).items)).toEqual(ids(two.items));
	});

	test("a bookmark that leads nowhere shows page 1: past the end, back past the start, or another tab's", async () => {
		const user = await makeUser();
		for (let i = 0; i < 5; i++) await makePost(user.id, { createdAt: ago(5 - i) });
		const place: CollectionPlace = { type: "USER", id: user.id };
		const one = await page(place, UNAUTHED_VIEWER);
		const oldest = one.items[one.items.length - 1];
		const newest = one.items[0];
		const tokenOf = (item: CollectionItem, section: "created" | "upcoming") =>
			encodePosition({ section, at: new Date(item.createdAt), table: "post", id: item.id });

		for (const raw of [
			{ page: "4", after: tokenOf(oldest, "created") } as Record<string, string>,
			{ page: "4", before: tokenOf(newest, "created") },
			{ page: "4", after: tokenOf(oldest, "upcoming") },
		]) {
			const shown = await page(place, UNAUTHED_VIEWER, raw);
			expect(shown.query, JSON.stringify(raw)).toMatchObject({ page: 1, cursor: null });
			expect(ids(shown.items)).toEqual(ids(one.items));
			expect(shown.previous).toBeNull();
		}
	});
});

describe("the events tab", () => {
	test("an upcoming event is first, even behind 55 past ones, and every one is on some page", async () => {
		const user = await makeUser();
		for (let i = 0; i < 55; i++) await makeEvent(user.id, ago(i + 1), { title: `bugfiftyfive past ${i}` });
		const upcoming = await makeEvent(user.id, ahead(3), { title: "bugfiftyfive upcoming" });

		const explore = await page(EXPLORE, UNAUTHED_VIEWER, { type: "event", search: "bugfiftyfive" });
		expect(explore.items[0].id).toBe(upcoming);
		expect(await allPages(EXPLORE, UNAUTHED_VIEWER, { type: "event", search: "bugfiftyfive" })).toHaveLength(56);
	});

	test("upcoming soonest first, then ended most recent first, across pages with no repeat or gap", async () => {
		const user = await makeUser();
		const upcoming: string[] = [];
		const ended: string[] = [];
		for (let i = 0; i < 10; i++) upcoming.push(await makeEvent(user.id, ahead(i + 1)));
		for (let i = 0; i < 10; i++) ended.push(await makeEvent(user.id, ago(i + 1)));
		const place: CollectionPlace = { type: "USER", id: user.id };

		const [one, two, ...rest] = await walkPages(place, UNAUTHED_VIEWER, { type: "event" });
		expect(ids(one.items)).toEqual([...upcoming, ended[0], ended[1]]);
		expect(ids(two.items)).toEqual(ended.slice(2));
		expect(rest).toEqual([]);
	});

	test("an event under way leads upcoming: started an hour ago, ending tomorrow, or with no end yet", async () => {
		const user = await makeUser();
		const soon = await makeEvent(user.id, ahead(1));
		const longRunning = await makeEvent(user.id, ago(3), { end: ahead(1) });
		const justStarted = await makeEvent(user.id, ago(HOUR));
		const over = await makeEvent(user.id, ago(3 * HOUR));
		const place: CollectionPlace = { type: "USER", id: user.id };

		expect(ids((await page(place, UNAUTHED_VIEWER, { type: "event" })).items)).toEqual([longRunning, justStarted, soon, over]);
	});

	test("a bookmark past an upcoming event that leads nowhere shows page 1 with the event under way", async () => {
		const user = await makeUser();
		const underWay = await makeEvent(user.id, ago(HOUR), { end: ahead(1) });
		const upcoming: string[] = [];
		for (let i = 0; i < 12; i++) upcoming.push(await makeEvent(user.id, ahead(i + 1)));
		const place: CollectionPlace = { type: "USER", id: user.id };

		const one = await page(place, UNAUTHED_VIEWER, { type: "event" });
		expect(ids(one.items)).toEqual([underWay, ...upcoming.slice(0, 11)]);
		await prisma.event.delete({ where: { id: upcoming[11] } });
		const shown = await follow(place, UNAUTHED_VIEWER, one, one.next);
		expect(shown.query).toMatchObject({ page: 1, cursor: null });
		expect(ids(shown.items)).toEqual([underWay, ...upcoming.slice(0, 11)]);
	});

	test("a page that runs out of upcoming events goes on to ended ones, and Previous comes back", async () => {
		const user = await makeUser();
		const upcoming: string[] = [];
		const ended: string[] = [];
		for (let i = 0; i < 15; i++) upcoming.push(await makeEvent(user.id, ahead(i + 1)));
		for (let i = 0; i < 15; i++) ended.push(await makeEvent(user.id, ago(i + 1)));
		const place: CollectionPlace = { type: "USER", id: user.id };

		const [one, two, three] = await walkPages(place, UNAUTHED_VIEWER, { type: "event" });
		expect(ids(two.items)).toEqual([...upcoming.slice(12), ...ended.slice(0, 9)]);
		expect(ids(three.items)).toEqual(ended.slice(9));
		const back = await follow(place, UNAUTHED_VIEWER, three, three.previous);
		expect(ids(back.items)).toEqual(ids(two.items));
		expect(ids(one.items)).toEqual(upcoming.slice(0, 12));
	});
});

describe("all: posts and events by when they were made", () => {
	test("equal times on both tables give the same order every time, and page 2 continues page 1", async () => {
		const user = await makeUser();
		const at = ago(1);
		for (let i = 0; i < 8; i++) {
			await makePost(user.id, { createdAt: at });
			await makeEvent(user.id, ahead(i + 1), { createdAt: at });
		}
		const place: CollectionPlace = { type: "USER", id: user.id };
		const first = await allPages(place, UNAUTHED_VIEWER);
		const again = await allPages(place, UNAUTHED_VIEWER);
		expect(first).toEqual(again);
		expect(first).toHaveLength(16);
		expect(new Set(first).size).toBe(16);
	});

	test("Previous across a post/event tie shows the same page as before", async () => {
		const user = await makeUser();
		const at = ago(1);
		for (let i = 0; i < 20; i++) {
			await makePost(user.id, { createdAt: at });
			await makeEvent(user.id, ahead(i + 1), { createdAt: at });
		}
		const place: CollectionPlace = { type: "USER", id: user.id };
		const pages = await walkPages(place, UNAUTHED_VIEWER);
		expect(pages.map((p) => p.items.length)).toEqual([12, 12, 12, 4]);
		// Page 2 holds the last posts and the first events: the tie between tables runs through it.
		expect(new Set(pages[1].items.map((item) => item.type))).toEqual(new Set(["post", "event"]));
		for (const i of [2, 3]) {
			const back = await follow(place, UNAUTHED_VIEWER, pages[i], pages[i].previous);
			expect(ids(back.items)).toEqual(ids(pages[i - 1].items));
		}
	});

	test("newest first by default, oldest reverses it", async () => {
		const user = await makeUser();
		const old = await makePost(user.id, { createdAt: ago(3) });
		const middle = await makeEvent(user.id, ahead(1), { createdAt: ago(2) });
		const recent = await makePost(user.id, { createdAt: ago(1) });
		const place: CollectionPlace = { type: "USER", id: user.id };
		expect(ids((await page(place, UNAUTHED_VIEWER)).items)).toEqual([recent, middle, old]);
		expect(ids((await page(place, UNAUTHED_VIEWER, { sort: "oldest" })).items)).toEqual([old, middle, recent]);
	});

	test("the post and event tabs hold one table each", async () => {
		const user = await makeUser();
		const post = await makePost(user.id);
		const event = await makeEvent(user.id, ahead(1));
		const place: CollectionPlace = { type: "USER", id: user.id };
		expect(ids((await page(place, UNAUTHED_VIEWER, { type: "post" })).items)).toEqual([post]);
		expect(ids((await page(place, UNAUTHED_VIEWER, { type: "event" })).items)).toEqual([event]);
	});

	test("a type and a topic filter combine", async () => {
		const user = await makeUser();
		await makePost(user.id, { tags: ["Ceramics"] });
		const event = await makeEvent(user.id, ahead(1), { tags: ["Ceramics"] });
		await makeEvent(user.id, ahead(2), { tags: ["Knitting"] });
		const place: CollectionPlace = { type: "USER", id: user.id };
		expect(ids((await page(place, UNAUTHED_VIEWER, { type: "event", tags: "ceramic" })).items)).toEqual([event]);
	});
});

describe("pins", () => {
	test("pinned first on a profile, never repeated later; not floated on Explore", async () => {
		const user = await makeUser();
		const older = await makePost(user.id, { title: "pinword older", createdAt: ago(5), pinnedAt: ago(1) });
		const newer = await makePost(user.id, { title: "pinword newer", createdAt: ago(1) });
		const pinnedEvent = await makeEvent(user.id, ahead(1), { title: "pinword event", createdAt: ago(4), pinnedAt: ago(0.5) });
		const place: CollectionPlace = { type: "USER", id: user.id };

		const profile = await allPages(place, UNAUTHED_VIEWER);
		expect(profile).toEqual([pinnedEvent, older, newer]);

		const explore = await page(EXPLORE, UNAUTHED_VIEWER, { search: "pinword" });
		expect(ids(explore.items)).toEqual([newer, pinnedEvent, older]);
	});

	test("pins lead page 1 only, and the rest of the profile pages on from there", async () => {
		const user = await makeUser();
		const pinned = await makePost(user.id, { createdAt: ago(30), pinnedAt: ago(1) });
		const rest: string[] = [];
		for (let i = 0; i < 14; i++) rest.push(await makePost(user.id, { createdAt: ago(14 - i) }));
		const place: CollectionPlace = { type: "USER", id: user.id };

		const [one, two, ...more] = await walkPages(place, UNAUTHED_VIEWER);
		expect(ids(one.items)).toEqual([pinned, ...rest.slice(3).reverse()]);
		expect(ids(two.items)).toEqual(rest.slice(0, 3).reverse());
		expect(more).toEqual([]);
		expect(ids((await follow(place, UNAUTHED_VIEWER, two, two.previous)).items)).toEqual(ids(one.items));
	});

	test("a page's pin on a member's post leads the page, and keeps its date order on the member's profile", async () => {
		const admin = await makeUser();
		const member = await makeUser();
		const guild = await makePage(admin.id, [member.id]);
		const pagePinned = await makePost(member.id, { onPage: guild.id, createdAt: ago(3), pinnedAt: ago(1) });
		const later = await makePost(member.id, { onPage: guild.id, createdAt: ago(2) });
		const personal = await makePost(member.id, { createdAt: ago(1) });

		expect(ids((await page({ type: "PAGE", id: guild.id }, UNAUTHED_VIEWER)).items)).toEqual([pagePinned, later]);
		expect(ids((await page({ type: "USER", id: member.id }, UNAUTHED_VIEWER)).items)).toEqual([personal, later, pagePinned]);
	});

	test("pinnedCount is for the profile's own person only", async () => {
		const user = await makeUser();
		const stranger = await makeUser();
		await makePost(user.id, { pinnedAt: ago(1) });
		const place: CollectionPlace = { type: "USER", id: user.id };
		const own = await page(place, { ...personalViewer(user.id, []), userId: user.id });
		expect(own.pinnedCount).toBe(1);
		expect(own.items[0].canPin).toBe(true);
		const theirs = await page(place, { ...personalViewer(stranger.id, []), userId: stranger.id });
		expect(theirs.pinnedCount).toBeNull();
		expect((await page(EXPLORE, UNAUTHED_VIEWER)).pinnedCount).toBeNull();
	});
});

describe("search and topics", () => {
	test("a topic contains what was picked, ignoring case: wood finds Woodworking", async () => {
		const user = await makeUser();
		const wood = await makePost(user.id, { tags: ["Woodworking"] });
		await makePost(user.id, { tags: ["Painting"] });
		const place: CollectionPlace = { type: "USER", id: user.id };
		expect(ids((await page(place, UNAUTHED_VIEWER, { tags: "wood" })).items)).toEqual([wood]);
	});

	test("two topics find items with either", async () => {
		const user = await makeUser();
		const wood = await makePost(user.id, { tags: ["Woodworking"], createdAt: ago(2) });
		const zine = await makeEvent(user.id, ahead(1), { tags: ["Zines"], createdAt: ago(1) });
		await makePost(user.id, { tags: ["Painting"] , createdAt: ago(3) });
		const place: CollectionPlace = { type: "USER", id: user.id };
		expect(ids((await page(place, UNAUTHED_VIEWER, { tags: "wood,zine" })).items)).toEqual([zine, wood]);
	});

	test("search matches the title, the description, or a topic", async () => {
		const user = await makeUser();
		const byTitle = await makePost(user.id, { title: "Loom night", createdAt: ago(3) });
		const byContent = await makePost(user.id, { title: "Other", content: "bring a loom", createdAt: ago(2) });
		const byTopic = await makePost(user.id, { title: "Third", tags: ["Looms"], createdAt: ago(1) });
		await makePost(user.id, { title: "Unrelated" });
		const place: CollectionPlace = { type: "USER", id: user.id };
		expect(ids((await page(place, UNAUTHED_VIEWER, { search: "LOOM" })).items)).toEqual([byTopic, byContent, byTitle]);
	});

	test("% and _ match only themselves, in a title and in a topic", async () => {
		const user = await makeUser();
		const percentTitle = await makePost(user.id, { title: "50% off", createdAt: ago(4) });
		const underscoreTopic = await makePost(user.id, { title: "Plain", tags: ["snake_case"], createdAt: ago(3) });
		await makePost(user.id, { title: "Nothing special", tags: ["plain"], createdAt: ago(2) });
		const place: CollectionPlace = { type: "USER", id: user.id };
		expect(ids((await page(place, UNAUTHED_VIEWER, { search: "%" })).items)).toEqual([percentTitle]);
		expect(ids((await page(place, UNAUTHED_VIEWER, { search: "_" })).items)).toEqual([underscoreTopic]);
		expect(ids((await page(place, UNAUTHED_VIEWER, { tags: "_" })).items)).toEqual([underscoreTopic]);
	});
});

describe("who you follow", () => {
	const PERSON = (id: string): CollectionPlace => ({ type: "USER", id });
	const as = (userId: string, pageId: string | null = null) => viewerFor(userId, pageId);

	const setVisibility = (table: "post" | "event", id: string, contentVisibility: ContentVisibility) =>
		table === "post"
			? prisma.post.update({ where: { id }, data: { contentVisibility } })
			: prisma.event.update({ where: { id }, data: { contentVisibility } });

	/** Explore narrowed to one test's rows by its search word. */
	const exploreFor = async (viewer: ViewerContext, word: string) =>
		ids((await page(EXPLORE, viewer, { search: word })).items).sort();

	test("a pending request sees Listed only; once approved, Unlisted and Followers only too", async () => {
		const author = await makeUser();
		const reader = await makeUser();
		const listed = await makePost(author.id, { title: "followword listed" });
		const unlisted = await makePost(author.id, { title: "followword unlisted" });
		const followers = await makePost(author.id, { title: "followword followers" });
		await setVisibility("post", unlisted, "UNLISTED");
		await setVisibility("post", followers, "FOLLOWERS_ONLY");

		await prisma.accessRequest.create({ data: { kind: "FOLLOW", requesterId: reader.id, targetUserId: author.id } });
		expect(await exploreFor(await as(reader.id), "followword")).toEqual([listed]);

		await prisma.follow.create({ data: { followerId: reader.id, followingUserId: author.id } });
		expect(await exploreFor(await as(reader.id), "followword")).toEqual([listed, unlisted, followers].sort());
		expect(await exploreFor(UNAUTHED_VIEWER, "followword")).toEqual([listed]);
	});

	test("your own Unlisted and Followers only posts are on your Explore", async () => {
		const me = await makeUser();
		const unlisted = await makePost(me.id, { title: "ownword unlisted" });
		const followers = await makePost(me.id, { title: "ownword followers" });
		await setVisibility("post", unlisted, "UNLISTED");
		await setVisibility("post", followers, "FOLLOWERS_ONLY");
		expect(await exploreFor(await as(me.id), "ownword")).toEqual([unlisted, followers].sort());
	});

	test("a member sees their page's Followers only post", async () => {
		const admin = await makeUser();
		const member = await makeUser();
		const outsider = await makeUser();
		const guild = await makePage(admin.id, [member.id]);
		const post = await prisma.post.create({
			data: { userId: admin.id, pageId: guild.id, asPageId: guild.id, title: "memberword", content: "x", status: "PUBLISHED", contentVisibility: "FOLLOWERS_ONLY" },
			select: { id: true },
		});
		expect(await exploreFor(await as(member.id), "memberword")).toEqual([post.id]);
		expect(await exploreFor(await as(outsider.id), "memberword")).toEqual([]);
	});

	test("a page that follows a person sees their Unlisted post while acting as the page; its admin as themselves doesn't", async () => {
		const author = await makeUser();
		const admin = await makeUser();
		const guild = await makePage(admin.id);
		const post = await makePost(author.id, { title: "pageword" });
		await setVisibility("post", post, "UNLISTED");
		await prisma.follow.create({ data: { followerPageId: guild.id, followingUserId: author.id } });

		expect(await exploreFor(await as(admin.id, guild.id), "pageword")).toEqual([post]);
		expect(await exploreFor(await as(admin.id), "pageword")).toEqual([]);
	});

	test("nobody sees an Invite only event, its host included", async () => {
		const host = await makeUser();
		const event = await makeEvent(host.id, ahead(2), { title: "inviteword" });
		await setVisibility("event", event, "INVITE_ONLY");
		await prisma.permission.create({ data: { userId: host.id, resourceId: event, resourceType: "EVENT", role: "HOST" } });
		expect(await exploreFor(await as(host.id), "inviteword")).toEqual([]);
	});

	test("hosting doesn't change Explore: a co-host sees a Followers only event there only once they follow", async () => {
		const alice = await makeUser();
		const coHost = await makeUser();
		const event = await makeEvent(alice.id, ahead(2), { title: "hostword" });
		await setVisibility("event", event, "FOLLOWERS_ONLY");
		await prisma.permission.createMany({
			data: [
				{ userId: alice.id, resourceId: event, resourceType: "EVENT", role: "HOST" },
				{ userId: coHost.id, resourceId: event, resourceType: "EVENT", role: "HOST" },
			],
		});

		const viewer = await as(coHost.id);
		expect(viewer.hostedEventIds).toContain(event);
		expect(await exploreFor(viewer, "hostword")).toEqual([]);
		expect(ids((await page(PERSON(alice.id), viewer)).items)).toContain(event);

		await prisma.follow.create({ data: { followerId: coHost.id, followingUserId: alice.id } });
		expect(await exploreFor(await as(coHost.id), "hostword")).toEqual([event]);
	});

	test("an RSVP or a live invite doesn't put an Unlisted event on Explore", async () => {
		const host = await makeUser();
		const guest = await makeUser();
		const invitee = await makeUser();
		const event = await makeEvent(host.id, ahead(2), { title: "rsvpword" });
		await setVisibility("event", event, "UNLISTED");
		await prisma.rsvp.create({ data: { eventId: event, userId: guest.id, name: "Guest", email: `guest${n}@example.com`, status: "GOING" } });
		await prisma.eventInvite.create({ data: { eventId: event, userId: invitee.id, invitedByUserId: host.id } });
		expect(await exploreFor(await as(guest.id), "rsvpword")).toEqual([]);
		expect(await exploreFor(await as(invitee.id), "rsvpword")).toEqual([]);
	});
});

describe("card counts", () => {
	test("each card counts its own published updates and its comments, and shows its latest update", async () => {
		const user = await makeUser();
		const post = await makePost(user.id, { createdAt: ago(2) });
		const quiet = await makePost(user.id, { createdAt: ago(3) });
		const event = await makeEvent(user.id, ahead(1), { createdAt: ago(1) });
		const update = (data: { parentPostId?: string; eventId?: string }, status: "PUBLISHED" | "DRAFT", title: string, createdAt: Date) =>
			prisma.post.create({ data: { userId: user.id, title, content: "u", status, contentVisibility: "LISTED", createdAt, ...data } });
		await update({ parentPostId: post }, "PUBLISHED", "first", ago(1.5));
		await update({ parentPostId: post }, "PUBLISHED", "latest", ago(1));
		await update({ parentPostId: post }, "DRAFT", "draft", ago(0.5));
		await update({ eventId: event }, "PUBLISHED", "event news", ago(0.5));
		await prisma.comment.createMany({
			data: [
				{ authorId: user.id, postId: post, content: "a" },
				{ authorId: user.id, eventId: event, content: "b" },
				{ authorId: user.id, eventId: event, content: "c" },
			],
		});

		const items = (await page({ type: "USER", id: user.id }, UNAUTHED_VIEWER)).items;
		const byId = new Map(items.map((item) => [item.id, item]));
		expect(byId.get(post)).toMatchObject({ _count: { updates: 2, comments: 1 }, recentUpdate: { title: "latest" } });
		expect(byId.get(event)).toMatchObject({ _count: { updates: 1, comments: 2 }, recentUpdate: { title: "event news" } });
		expect(byId.get(quiet)).toMatchObject({ _count: { updates: 0, comments: 0 }, recentUpdate: null });
	});
});

describe("map view", () => {
	test("is the same page as grid view, and the toggle follows located events whatever the filters", async () => {
		const user = await makeUser();
		await makeEvent(user.id, ahead(1), { latitude: 45.5, longitude: -122.6 });
		await makePost(user.id);
		const place: CollectionPlace = { type: "USER", id: user.id };
		const grid = await page(place, UNAUTHED_VIEWER);
		const map = await page(place, UNAUTHED_VIEWER, { view: "map" });
		expect(ids(map.items)).toEqual(ids(grid.items));
		expect(grid.hasLocationData).toBe(true);
		expect((await page(place, UNAUTHED_VIEWER, { type: "post" })).hasLocationData).toBe(true);

		const other = await makeUser();
		await makeEvent(other.id, ahead(1));
		expect((await page({ type: "USER", id: other.id }, UNAUTHED_VIEWER)).hasLocationData).toBe(false);
	});
});
