/**
 * Handing an event on (§5.6) and update authorship (§5.5), on a real database:
 * only the owner changes, every update keeps its author, a member's page event goes only to a
 * host the page lets post, and an account deletion leaves the author's updates as tombstones that
 * pass `posts_author_or_tombstone`.
 */
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { prisma } from "@/lib/utils/server/prisma";
import { addEventHost, cancelEvent, createEvent, createEventUpdate, removeEventHost, updateEvent } from "@/lib/utils/server/event";
import { emitActivity } from "@/lib/utils/server/activity";
import { deleteAccount } from "@/lib/utils/server/user";
import { personalViewer } from "@/lib/utils/server/visibility";
import { resetDatabase } from "../helpers/reset-db";

vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));
vi.mock("next/server", () => ({ after: () => undefined }));
vi.mock("@/lib/utils/server/activity", () => ({ emitActivity: vi.fn(async () => {}) }));
vi.mock("@/lib/utils/server/email/emails", () => ({
	sendEventEmails: vi.fn(async () => ({ ok: true })),
	sendEventInviteEmails: vi.fn(async () => ({ ok: true })),
}));

const WHEN = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
let n = 0;

async function makeUser() {
	n += 1;
	const handle = `handoff${n}`;
	return prisma.user.create({
		data: {
			email: `${handle}@example.com`,
			passwordHash: "test",
			handle,
			displayName: handle,
			contentVisibility: "LISTED",
			profileVisibility: "PUBLIC",
			emailVerified: new Date(),
			setupCompletedAt: new Date(),
		},
		select: { id: true },
	});
}

/** A viewer as the server builds one, from the database's roles. */
async function viewer(userId: string) {
	const roles = await prisma.permission.findMany({
		where: { userId, resourceType: "PAGE" },
		select: { resourceId: true, role: true },
	});
	const hosted = await prisma.permission.findMany({
		where: { userId, resourceType: "EVENT", role: "HOST" },
		select: { resourceId: true },
	});
	return {
		...personalViewer(userId, roles.map((r) => ({ pageId: r.resourceId, role: r.role })), hosted.map((h) => h.resourceId)),
		userId,
	};
}

async function publishedEvent(userId: string, pageId?: string) {
	return createEvent(userId, {
		title: `Handoff ${n}`,
		content: "Come",
		eventDateTime: WHEN,
		eventTimezone: "America/Los_Angeles",
		location: "Hall",
		isDraft: false,
		...(pageId ? { pageId, asPageId: null } : {}),
	});
}

async function updateAuthors(eventId: string) {
	const rows = await prisma.post.findMany({
		where: { eventId },
		select: { content: true, userId: true, asPageId: true, deletedAs: true },
		orderBy: { createdAt: "asc" },
	});
	return rows;
}

beforeAll(async () => {
	await resetDatabase(process.env.DATABASE_URL!);
});

afterAll(async () => {
	await prisma.$disconnect();
});

describe("handing an event on", () => {
	test("the owner leaving moves only the owner; every update keeps its author", async () => {
		const [a, b, c] = await Promise.all([makeUser(), makeUser(), makeUser()]);
		const id = await publishedEvent(a.id);
		await addEventHost(await viewer(a.id), id, b.id);
		await addEventHost(await viewer(a.id), id, c.id);
		await createEventUpdate(await viewer(a.id), id, { content: "from a" });
		await createEventUpdate(await viewer(c.id), id, { content: "from c" });
		const before = await prisma.event.findUniqueOrThrow({ where: { id }, select: { contentVisibility: true } });

		await removeEventHost(await viewer(a.id), id, a.id);

		const event = await prisma.event.findUniqueOrThrow({ where: { id }, select: { userId: true, contentVisibility: true } });
		expect(event.userId).toBe(b.id);
		expect(event.contentVisibility).toBe(before.contentVisibility);
		expect(await updateAuthors(id)).toEqual([
			{ content: "from a", userId: a.id, asPageId: null, deletedAs: null },
			{ content: "from c", userId: c.id, asPageId: null, deletedAs: null },
		]);
		expect(await prisma.permission.count({ where: { resourceId: id, userId: a.id } })).toBe(0);
	});

	test("a member's page event skips a host the page won't let post, and refuses when none can", async () => {
		const [creator, admin, a, outsider, c] = await Promise.all([makeUser(), makeUser(), makeUser(), makeUser(), makeUser()]);
		const page = await prisma.page.create({
			data: { createdByUserId: creator.id, name: `Shop ${n}`, handle: `shop${n}`, contentVisibility: "LISTED", allowMemberPosts: true },
			select: { id: true, name: true },
		});
		await prisma.permission.createMany({
			data: [
				{ userId: admin.id, resourceId: page.id, resourceType: "PAGE", role: "ADMIN" },
				{ userId: a.id, resourceId: page.id, resourceType: "PAGE", role: "MEMBER" },
				{ userId: c.id, resourceId: page.id, resourceType: "PAGE", role: "MEMBER" },
			],
		});

		// The outsider is added first, so the oldest host is the one who can't post there.
		const picked = await publishedEvent(a.id, page.id);
		await addEventHost(await viewer(a.id), picked, outsider.id);
		await addEventHost(await viewer(a.id), picked, c.id);
		await removeEventHost(await viewer(a.id), picked, a.id);
		expect((await prisma.event.findUniqueOrThrow({ where: { id: picked }, select: { userId: true } })).userId).toBe(c.id);

		const stuck = await publishedEvent(a.id, page.id);
		await addEventHost(await viewer(a.id), stuck, outsider.id);
		await expect(removeEventHost(await viewer(a.id), stuck, a.id)).rejects.toThrow(
			`No other host can post to ${page.name}. Add one who can, or cancel the event.`,
		);
		expect((await prisma.event.findUniqueOrThrow({ where: { id: stuck }, select: { userId: true } })).userId).toBe(a.id);
		expect(await prisma.permission.count({ where: { resourceId: stuck, userId: a.id, role: "HOST" } })).toBe(1);
	});

	test("an outside host's update on a page event speaks as them, not the page", async () => {
		const [admin, outsider] = await Promise.all([makeUser(), makeUser()]);
		const page = await prisma.page.create({
			data: { createdByUserId: admin.id, name: `Club ${n}`, handle: `club${n}`, contentVisibility: "LISTED" },
			select: { id: true },
		});
		await prisma.permission.create({ data: { userId: admin.id, resourceId: page.id, resourceType: "PAGE", role: "ADMIN" } });
		const id = await createEvent(admin.id, {
			title: "As the page", content: "Come", eventDateTime: WHEN, eventTimezone: "America/Los_Angeles",
			location: "Hall", isDraft: false, pageId: page.id, asPageId: page.id,
		});
		await addEventHost(await viewer(admin.id), id, outsider.id);

		await createEventUpdate(await viewer(outsider.id), id, { content: "outside" });

		const [update] = await updateAuthors(id);
		expect(update).toEqual({ content: "outside", userId: outsider.id, asPageId: null, deletedAs: null });
		const row = await prisma.post.findFirstOrThrow({ where: { eventId: id }, select: { pageId: true } });
		expect(row.pageId).toBe(page.id);
	});
});

// §5.3: a notice names the person who acted. It names a page only when the event speaks as that
// page and they may speak for it, never because the profile switcher is on some page.
describe("who an event notice names", () => {
	async function makePage(adminId: string) {
		const page = await prisma.page.create({
			data: { createdByUserId: adminId, name: `Voice ${n}`, handle: `voice${n}`, contentVisibility: "LISTED" },
			select: { id: true },
		});
		await prisma.permission.create({ data: { userId: adminId, resourceId: page.id, resourceType: "PAGE", role: "ADMIN" } });
		return page;
	}
	const actorFor = (action: string) => vi.mocked(emitActivity).mock.calls.find((call) => call[0] === action)?.[1];

	test("switched to a page, changing and cancelling your personal event names you", async () => {
		const alice = await makeUser();
		const guild = await makePage(alice.id);
		const id = await publishedEvent(alice.id);
		const asGuild = { ...(await viewer(alice.id)), actingPageId: guild.id };
		vi.mocked(emitActivity).mockClear();

		await updateEvent(asGuild, id, { location: "Somewhere else" });
		await cancelEvent(asGuild, id);

		expect(actorFor("event.changed")).toEqual({ type: "USER", id: alice.id });
		expect(actorFor("event.cancelled")).toEqual({ type: "USER", id: alice.id });
	});

	test("an editor cancelling an event posted as their page names the page; a host who isn't one is named as themselves", async () => {
		const [admin, outsider] = await Promise.all([makeUser(), makeUser()]);
		const guild = await makePage(admin.id);
		const create = () => createEvent(admin.id, {
			title: "As the page", content: "Come", eventDateTime: WHEN, eventTimezone: "America/Los_Angeles",
			location: "Hall", isDraft: false, pageId: guild.id, asPageId: guild.id,
		});
		const byEditor = await create();
		const byHost = await create();
		await addEventHost(await viewer(admin.id), byHost, outsider.id);
		vi.mocked(emitActivity).mockClear();

		await cancelEvent(await viewer(admin.id), byEditor);
		expect(actorFor("event.cancelled")).toEqual({ type: "PAGE", id: guild.id });

		vi.mocked(emitActivity).mockClear();
		await cancelEvent(await viewer(outsider.id), byHost);
		expect(actorFor("event.cancelled")).toEqual({ type: "USER", id: outsider.id });
	});
});

describe("deleting an account", () => {
	test("the event passes on and the author's update becomes a tombstone the CHECK accepts", async () => {
		const [a, b] = await Promise.all([makeUser(), makeUser()]);
		const id = await publishedEvent(a.id);
		await addEventHost(await viewer(a.id), id, b.id);
		await createEventUpdate(await viewer(a.id), id, { content: "goodbye" });
		await createEventUpdate(await viewer(b.id), id, { content: "still here" });

		await deleteAccount(a.id, []);

		expect((await prisma.event.findUniqueOrThrow({ where: { id }, select: { userId: true } })).userId).toBe(b.id);
		expect(await updateAuthors(id)).toEqual([
			{ content: "", userId: null, asPageId: null, deletedAs: "USER" },
			{ content: "still here", userId: b.id, asPageId: null, deletedAs: null },
		]);
	});

	test("an ordinary post can never lose its author (posts_author_or_tombstone)", async () => {
		const a = await makeUser();
		const post = await prisma.post.create({
			data: { userId: a.id, content: "mine", status: "PUBLISHED", contentVisibility: "LISTED" },
			select: { id: true },
		});
		await expect(prisma.post.update({ where: { id: post.id }, data: { userId: null, deletedAs: "USER" } })).rejects.toThrow();
	});
});
