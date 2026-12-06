/**
 * The shared save: who may publish, a text save that cannot undo a publish,
 * two publishes notifying once, and a move with a pin in one save.
 */
import { beforeAll, describe, expect, test, vi } from "vitest";
import { prisma } from "@/lib/utils/server/prisma";
import { createPost, updatePost } from "@/lib/utils/server/post";
import { personalViewer } from "@/lib/utils/server/visibility";
import { resetDatabase } from "../helpers/reset-db";

vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));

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
		await expect(updatePost(viewer(editor.id, page.id, "EDITOR"), post.id, { asPageId: null, status: "PUBLISHED" })).rejects.toThrow(/only edit your own/i);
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
