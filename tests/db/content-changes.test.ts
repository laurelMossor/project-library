/**
 * The shared save: who may publish (a top-level post, a reply, an event update), a text save
 * that cannot undo a publish, two publishes notifying once, and a move with a pin in one save.
 */
import { beforeAll, describe, expect, test, vi } from "vitest";
import { prisma } from "@/lib/utils/server/prisma";
import { createPost, updatePost } from "@/lib/utils/server/post";
import { createEvent } from "@/lib/utils/server/event";
import { personalViewer } from "@/lib/utils/server/visibility";
import { resetDatabase } from "../helpers/reset-db";

vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));

const WHEN = new Date("2027-06-01T18:00:00.000Z");
let n = 0;

async function makeUser() {
	n += 1;
	const handle = `change${n}`;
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

function viewer(userId: string, pageId?: string, role: "ADMIN" | "EDITOR" | "MEMBER" = "ADMIN") {
	return { ...personalViewer(userId, pageId ? [{ pageId, role }] : []), userId };
}

beforeAll(async () => {
	await resetDatabase(process.env.DATABASE_URL!);
});

describe("content changes", () => {
	test("a removed member's publish writes nothing", async () => {
		const author = await makeUser();
		const page = await prisma.page.create({
			data: {
				createdByUserId: author.id,
				name: "Left",
				handle: `left${n}`,
				contentVisibility: "LISTED",
				allowMemberPosts: true,
				membershipPolicy: "INVITE_ONLY",
			},
			select: { id: true },
		});
		await prisma.permission.create({
			data: { userId: author.id, resourceId: page.id, resourceType: "PAGE", role: "MEMBER" },
		});
		const post = await createPost(author.id, { content: "leftover", title: "Leftover", pageId: page.id });
		await prisma.permission.deleteMany({ where: { userId: author.id, resourceId: page.id } });
		await expect(updatePost(viewer(author.id), post.id, { status: "PUBLISHED" })).rejects.toThrow(/permission to post to this page/i);
		const stored = await prisma.post.findUniqueOrThrow({ where: { id: post.id }, select: { status: true } });
		expect(stored.status).toBe("DRAFT");
	});

	test("a removed member can't publish or start a reply on the page, and still hosts (and updates) an event they posted there", async () => {
		const author = await makeUser();
		const page = await prisma.page.create({
			data: {
				createdByUserId: author.id,
				name: "Left later",
				handle: `leftlater${n}`,
				contentVisibility: "LISTED",
				allowMemberPosts: true,
				membershipPolicy: "INVITE_ONLY",
			},
			select: { id: true },
		});
		await prisma.permission.create({
			data: { userId: author.id, resourceId: page.id, resourceType: "PAGE", role: "MEMBER" },
		});
		const post = await createPost(author.id, { content: "mine", title: "Mine", pageId: page.id });
		await updatePost(viewer(author.id, page.id, "MEMBER"), post.id, { status: "PUBLISHED" });
		const reply = await createPost(author.id, { content: "reply", parentPostId: post.id });
		const eventId = await createEvent(author.id, { title: "Meet", content: "Come", eventDateTime: WHEN, eventTimezone: "America/Los_Angeles", location: "Hall", pageId: page.id });
		const update = await createPost(author.id, { content: "update", eventId });
		await prisma.permission.deleteMany({ where: { userId: author.id, resourceId: page.id } });

		await expect(updatePost(viewer(author.id), reply.id, { status: "PUBLISHED" })).rejects.toThrow(/permission to post to this page/i);
		expect((await prisma.post.findUniqueOrThrow({ where: { id: reply.id }, select: { status: true } })).status).toBe("DRAFT");
		await expect(createPost(author.id, { content: "late", parentPostId: post.id })).rejects.toThrow(/permission to post to this page/i);

		// They still host the event, and hosting is enough to post an update (§5.5): an update
		// already started can publish, and a new one posts, under their own name.
		await updatePost(viewer(author.id), update.id, { status: "PUBLISHED" });
		expect((await prisma.post.findUniqueOrThrow({ where: { id: update.id }, select: { status: true } })).status).toBe("PUBLISHED");
		const late = await createPost(author.id, { content: "late", eventId });
		expect(late).toMatchObject({ userId: author.id, pageId: page.id, asPageId: null, status: "PUBLISHED" });
	});

	test("an editor cannot publish someone else's draft in that person's name", async () => {
		const author = await makeUser();
		const editor = await makeUser();
		const page = await prisma.page.create({
			data: {
				createdByUserId: author.id,
				name: "Voice",
				handle: `voice${n}`,
				contentVisibility: "LISTED",
				allowMemberPosts: true,
				membershipPolicy: "INVITE_ONLY",
			},
			select: { id: true },
		});
		await prisma.permission.createMany({
			data: [
				{ userId: author.id, resourceId: page.id, resourceType: "PAGE", role: "ADMIN" },
				{ userId: editor.id, resourceId: page.id, resourceType: "PAGE", role: "EDITOR" },
			],
		});
		const post = await createPost(author.id, { content: "theirs", title: "Theirs", asPageId: page.id });
		await expect(updatePost(viewer(editor.id, page.id, "EDITOR"), post.id, { asPageId: null, status: "PUBLISHED" })).rejects.toThrow(/only edit your own|Posting as/i);
		const stored = await prisma.post.findUniqueOrThrow({ where: { id: post.id }, select: { asPageId: true, status: true } });
		expect(stored).toEqual({ asPageId: page.id, status: "DRAFT" });
	});

	test("a text save cannot put a post back to draft, and two publishes notify once", async () => {
		const author = await makeUser();
		const member = await makeUser();
		const page = await prisma.page.create({
			data: {
				createdByUserId: author.id,
				name: "Notify",
				handle: `notify${n}`,
				contentVisibility: "LISTED",
				allowMemberPosts: true,
				membershipPolicy: "INVITE_ONLY",
			},
			select: { id: true },
		});
		await prisma.permission.createMany({
			data: [
				{ userId: author.id, resourceId: page.id, resourceType: "PAGE", role: "ADMIN" },
				{ userId: member.id, resourceId: page.id, resourceType: "PAGE", role: "MEMBER" },
			],
		});
		const post = await createPost(author.id, { content: "race", title: "Race", asPageId: page.id });
		const me = viewer(author.id, page.id, "ADMIN");
		await Promise.all([
			updatePost(me, post.id, { title: "Edited" }),
			updatePost(me, post.id, { status: "PUBLISHED" }),
			updatePost(me, post.id, { status: "PUBLISHED" }),
		]);
		const stored = await prisma.post.findUniqueOrThrow({ where: { id: post.id }, select: { status: true, title: true } });
		expect(stored.status).toBe("PUBLISHED");
		expect(["Race", "Edited"]).toContain(stored.title);
		const notes = await prisma.notification.count({ where: { objectId: post.id, type: "PAGE_ACTIVITY" } });
		expect(notes).toBe(1);
	});

	test("publishing an update notifies nobody", async () => {
		const author = await makeUser();
		const page = await prisma.page.create({
			data: {
				createdByUserId: author.id,
				name: "Updates",
				handle: `updates${n}`,
				contentVisibility: "LISTED",
				membershipPolicy: "INVITE_ONLY",
			},
			select: { id: true },
		});
		await prisma.permission.create({
			data: { userId: author.id, resourceId: page.id, resourceType: "PAGE", role: "ADMIN" },
		});
		await prisma.permission.create({
			data: { userId: (await makeUser()).id, resourceId: page.id, resourceType: "PAGE", role: "MEMBER" },
		});
		const parent = await createPost(author.id, { content: "parent", title: "Parent", asPageId: page.id });
		await updatePost(viewer(author.id, page.id), parent.id, { status: "PUBLISHED" });
		const before = await prisma.notification.count({ where: { objectId: parent.id } });
		const update = await createPost(author.id, { content: "update", parentPostId: parent.id });
		await updatePost(viewer(author.id, page.id), update.id, { status: "PUBLISHED" });
		const after = await prisma.notification.count({ where: { objectId: { in: [parent.id, update.id] } } });
		expect(after).toBe(before);
	});

	test("a move and a pin are one save", async () => {
		const author = await makeUser();
		const page = await prisma.page.create({
			data: {
				createdByUserId: author.id,
				name: "Pin",
				handle: `pin${n}`,
				contentVisibility: "LISTED",
				allowMemberPosts: true,
				membershipPolicy: "INVITE_ONLY",
			},
			select: { id: true },
		});
		await prisma.permission.create({
			data: { userId: author.id, resourceId: page.id, resourceType: "PAGE", role: "ADMIN" },
		});
		const post = await createPost(author.id, { content: "moving", title: "Moving" });
		await updatePost(viewer(author.id, page.id), post.id, {
			pageId: page.id,
			asPageId: null,
			showOnAuthorProfile: true,
			pinned: true,
		});
		const stored = await prisma.post.findUniqueOrThrow({
			where: { id: post.id },
			select: { pageId: true, pinnedAt: true },
		});
		expect(stored.pageId).toBe(page.id);
		expect(stored.pinnedAt).not.toBeNull();
	});
});

describe("createEvent coordinates", () => {
	test("a blank pin is stored as no pin, not 0, 0", async () => {
		const author = await makeUser();
		const eventId = await createEvent(author.id, {
			title: "Meet", content: "Come", eventDateTime: WHEN, eventTimezone: "America/Los_Angeles", location: "Hall",
			latitude: "" as unknown as number, longitude: "" as unknown as number,
		});
		const stored = await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { latitude: true, longitude: true } });
		expect(stored).toEqual({ latitude: null, longitude: null });
	});
});
