/**
 * A draft's visibility is what the form sends. A move carries it over.
 * A published item, an update, a reply, and a member post past its page are refused.
 * An update or reply publishes only after its parent, and a save that overlaps a setting change
 * is checked against the new setting.
 */
import { beforeAll, describe, expect, test, vi } from "vitest";

vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));
import { prisma } from "@/lib/utils/server/prisma";
import { createPost, updatePost } from "@/lib/utils/server/post";
import { createEvent, updateEvent } from "@/lib/utils/server/event";
import { updateProfileWithCascade } from "@/lib/utils/server/profile-update";
import { applyContentSettingChange, lockContentSetting, personalViewer } from "@/lib/utils/server/visibility";
import { resetDatabase } from "../helpers/reset-db";

const WHEN = new Date("2027-06-01T18:00:00.000Z");
let n = 0;

async function makeUser() {
	n += 1;
	const handle = `draft${n}`;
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

async function makePage(ownerId: string, contentVisibility: "LISTED" | "UNLISTED" | "FOLLOWERS_ONLY", role: "ADMIN" | "EDITOR" | "MEMBER") {
	n += 1;
	const page = await prisma.page.create({
		data: {
			createdByUserId: ownerId,
			name: `Draft page ${n}`,
			handle: `draftpage${n}`,
			contentVisibility,
			allowMemberPosts: true,
			membershipPolicy: "INVITE_ONLY",
		},
		select: { id: true },
	});
	await prisma.permission.create({
		data: { userId: ownerId, resourceId: page.id, resourceType: "PAGE", role },
	});
	return page;
}

function viewer(userId: string, pageId?: string, role: "ADMIN" | "EDITOR" | "MEMBER" = "ADMIN") {
	return { ...personalViewer(userId, pageId ? [{ pageId, role }] : []), userId };
}

async function postVis(id: string) {
	return prisma.post.findUniqueOrThrow({
		where: { id },
		select: { contentVisibility: true, status: true, pageId: true, asPageId: true, parentPostId: true, updatedAt: true, pinnedAt: true, title: true },
	});
}

beforeAll(async () => {
	await resetDatabase(process.env.DATABASE_URL!);
});

describe("a draft's visibility", () => {
	test("a chosen visibility is saved, and an event uses the same step", async () => {
		const author = await makeUser();
		const me = viewer(author.id);
		const post = await createPost(author.id, { content: "hello", title: "Hello" });
		expect((await postVis(post.id)).contentVisibility).toBe("LISTED");
		await updatePost(me, post.id, { contentVisibility: "UNLISTED" });
		expect((await postVis(post.id)).contentVisibility).toBe("UNLISTED");

		const eventId = await createEvent(author.id, {
			title: "Night",
			content: "Come",
			eventDateTime: WHEN,
			location: "Hall",
			isDraft: true,
		});
		await updateEvent(me, eventId, { contentVisibility: "FOLLOWERS_ONLY" });
		const saved = await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { contentVisibility: true } });
		expect(saved.contentVisibility).toBe("FOLLOWERS_ONLY");
	});

	test("changing Post to carries the visibility onto what that page allows", async () => {
		const author = await makeUser();
		const page = await makePage(author.id, "FOLLOWERS_ONLY", "MEMBER");
		const post = await createPost(author.id, { content: "mine", title: "Mine" });
		await updatePost(viewer(author.id, page.id, "MEMBER"), post.id, {
			pageId: page.id,
			asPageId: null,
			showOnAuthorProfile: true,
		});
		const saved = await postVis(post.id);
		expect(saved.pageId).toBe(page.id);
		expect(saved.asPageId).toBeNull();
		expect(saved.contentVisibility).toBe("FOLLOWERS_ONLY");
	});

	test("changing Posting as on the same page lowers a listed draft", async () => {
		const author = await makeUser();
		const page = await makePage(author.id, "FOLLOWERS_ONLY", "EDITOR");
		const post = await createPost(author.id, { content: "as the page", title: "Voice", asPageId: page.id });
		await updatePost(viewer(author.id, page.id, "EDITOR"), post.id, { contentVisibility: "LISTED" });
		await updatePost(viewer(author.id, page.id, "EDITOR"), post.id, { asPageId: null });
		const saved = await postVis(post.id);
		expect(saved.asPageId).toBeNull();
		expect(saved.pageId).toBe(page.id);
		expect(saved.contentVisibility).toBe("FOLLOWERS_ONLY");
	});

	test("changing Post to and Posting as together carries the visibility once", async () => {
		const author = await makeUser();
		const from = await makePage(author.id, "LISTED", "EDITOR");
		const to = await makePage(author.id, "FOLLOWERS_ONLY", "MEMBER");
		const post = await createPost(author.id, { content: "moving", title: "Move", asPageId: from.id });
		await updatePost(viewer(author.id, from.id, "EDITOR"), post.id, {
			pageId: to.id,
			asPageId: null,
			showOnAuthorProfile: true,
		});
		const saved = await postVis(post.id);
		expect(saved.pageId).toBe(to.id);
		expect(saved.asPageId).toBeNull();
		expect(saved.contentVisibility).toBe("FOLLOWERS_ONLY");
	});

	test("walkthrough 7: a stale Listed publish is refused for a member post and kept for the page", async () => {
		const alice = await makeUser();
		const sam = await makeUser();
		const page = await makePage(alice.id, "LISTED", "ADMIN");
		await prisma.permission.create({
			data: { userId: sam.id, resourceId: page.id, resourceType: "PAGE", role: "MEMBER" },
		});
		const memberDraft = await createPost(sam.id, { content: "member", title: "Member", pageId: page.id });
		const asPage = await createPost(alice.id, { content: "page", title: "Page", asPageId: page.id });
		await updateProfileWithCascade("PAGE", page.id, {}, { contentVisibility: "FOLLOWERS_ONLY" });
		expect((await postVis(memberDraft.id)).contentVisibility).toBe("FOLLOWERS_ONLY");

		await expect(updatePost(viewer(sam.id, page.id, "MEMBER"), memberDraft.id, {
			content: "member",
			contentVisibility: "LISTED",
			status: "PUBLISHED",
		})).rejects.toThrow(/can't be Listed while it's set to Followers only/);
		expect((await postVis(memberDraft.id)).status).toBe("DRAFT");
		expect((await postVis(memberDraft.id)).contentVisibility).toBe("FOLLOWERS_ONLY");

		await updatePost(viewer(alice.id, page.id, "ADMIN"), asPage.id, {
			content: "page",
			contentVisibility: "LISTED",
			status: "PUBLISHED",
		});
		const published = await postVis(asPage.id);
		expect(published.status).toBe("PUBLISHED");
		expect(published.contentVisibility).toBe("LISTED");
	});

	test("walkthrough 8: publishing the visibility on screen stays there, and a second press writes nothing", async () => {
		const alice = await makeUser();
		const sam = await makeUser();
		const page = await makePage(alice.id, "FOLLOWERS_ONLY", "ADMIN");
		await prisma.permission.create({
			data: { userId: sam.id, resourceId: page.id, resourceType: "PAGE", role: "MEMBER" },
		});
		const draft = await createPost(sam.id, { content: "up", title: "Up", pageId: page.id });
		await updateProfileWithCascade("PAGE", page.id, {}, { contentVisibility: "LISTED" });
		expect((await postVis(draft.id)).contentVisibility).toBe("LISTED");

		const me = viewer(sam.id, page.id, "MEMBER");
		await updatePost(me, draft.id, { content: "up", contentVisibility: "FOLLOWERS_ONLY", status: "PUBLISHED" });
		const once = await postVis(draft.id);
		expect(once.status).toBe("PUBLISHED");
		expect(once.contentVisibility).toBe("FOLLOWERS_ONLY");

		await updatePost(me, draft.id, { contentVisibility: "FOLLOWERS_ONLY", status: "PUBLISHED" });
		const twice = await postVis(draft.id);
		expect(twice.updatedAt.getTime()).toBe(once.updatedAt.getTime());
	});

	test("walkthrough 9: an unknown parent is dropped, an empty save writes nothing, and status null is refused", async () => {
		const author = await makeUser();
		const stranger = await makeUser();
		const draft = await createPost(author.id, { content: "crafted", title: "Crafted" });
		await updatePost(viewer(author.id), draft.id, { status: "PUBLISHED", parent: { id: "nope" } });
		const published = await postVis(draft.id);
		expect(published.status).toBe("PUBLISHED");
		expect(published.parentPostId).toBeNull();

		const before = published.updatedAt;
		await updatePost(viewer(stranger.id), draft.id, {});
		expect((await postVis(draft.id)).updatedAt.getTime()).toBe(before.getTime());

		await expect(updatePost(viewer(author.id), draft.id, { status: null })).rejects.toThrow(/Invalid update/);
	});

	test("walkthrough 10: a text save after publish cannot put the post back to draft", async () => {
		const alice = await makeUser();
		const sam = await makeUser();
		const page = await makePage(alice.id, "LISTED", "EDITOR");
		await prisma.permission.create({
			data: { userId: sam.id, resourceId: page.id, resourceType: "PAGE", role: "EDITOR" },
		});
		const draft = await createPost(alice.id, { content: "shared", title: "Shared", asPageId: page.id });
		await updatePost(viewer(sam.id, page.id, "EDITOR"), draft.id, { status: "PUBLISHED" });
		await updatePost(viewer(alice.id, page.id, "EDITOR"), draft.id, { title: "Edited" });
		const saved = await postVis(draft.id);
		expect(saved.status).toBe("PUBLISHED");
		expect(saved.title).toBe("Edited");
	});

	test("publishing twice writes nothing the second time", async () => {
		const author = await makeUser();
		const post = await createPost(author.id, { content: "twice", title: "Twice" });
		const me = viewer(author.id);
		await updatePost(me, post.id, { status: "PUBLISHED", contentVisibility: "LISTED" });
		const once = await postVis(post.id);
		await updatePost(me, post.id, { status: "PUBLISHED", contentVisibility: "LISTED" });
		expect((await postVis(post.id)).updatedAt.getTime()).toBe(once.updatedAt.getTime());
	});

	test("refuses a published change, an update, a reply, someone else's member post, an unknown value, and a pin carrying a visibility", async () => {
		const author = await makeUser();
		const editor = await makeUser();
		const page = await makePage(editor.id, "LISTED", "EDITOR");
		await prisma.permission.create({
			data: { userId: author.id, resourceId: page.id, resourceType: "PAGE", role: "MEMBER" },
		});
		const me = viewer(author.id, page.id, "MEMBER");
		const published = await createPost(author.id, { content: "live", title: "Live" });
		await updatePost(viewer(author.id), published.id, { status: "PUBLISHED" });
		await expect(updatePost(viewer(author.id), published.id, { contentVisibility: "UNLISTED" })).rejects.toThrow(/can't change after it's published/);

		const parent = await createPost(author.id, { content: "parent", title: "Parent" });
		const reply = await createPost(author.id, { content: "reply", parentPostId: parent.id });
		await expect(updatePost(me, reply.id, { contentVisibility: "UNLISTED" })).rejects.toThrow(/follows what it updates/);

		const eventId = await createEvent(author.id, { title: "E", content: "body", eventDateTime: WHEN, eventTimezone: "America/Los_Angeles", location: "Hall" });
		const update = await createPost(author.id, { content: "update", eventId });
		await expect(updatePost(me, update.id, { contentVisibility: "UNLISTED" })).rejects.toThrow(/follows what it updates/);

		const memberDraft = await createPost(author.id, { content: "theirs", title: "Theirs", pageId: page.id });
		await expect(updatePost(viewer(editor.id, page.id, "EDITOR"), memberDraft.id, { contentVisibility: "UNLISTED" })).rejects.toThrow(/not found/i);

		await expect(updatePost(me, parent.id, { contentVisibility: "PRIVATE" })).rejects.toThrow(/Invalid update/);

		await expect(updatePost(viewer(author.id), published.id, { pinned: true, contentVisibility: "FOLLOWERS_ONLY" })).rejects.toThrow(/can't change after it's published/);
		expect((await postVis(published.id)).pinnedAt).toBeNull();
	});

	test("an update or reply publishes only after what it updates, so it never follows a draft parent", async () => {
		const author = await makeUser();
		const me = viewer(author.id);
		const parent = await createPost(author.id, { content: "parent", title: "Parent" });
		const reply = await createPost(author.id, { content: "reply", parentPostId: parent.id });
		const eventId = await createEvent(author.id, { title: "Night", content: "Come", eventDateTime: WHEN, location: "Hall", isDraft: true });
		await expect(createPost(author.id, { content: "update", eventId })).rejects.toThrow(/published event/i);

		await expect(updatePost(me, reply.id, { status: "PUBLISHED" })).rejects.toThrow(/Publish what this updates first/);
		expect((await postVis(reply.id)).status).toBe("DRAFT");

		await updatePost(me, parent.id, { status: "PUBLISHED" });
		await updateEvent(me, eventId, { status: "PUBLISHED", eventTimezone: "America/Los_Angeles" });
		const update = await createPost(author.id, { content: "update", eventId });
		for (const id of [reply.id, update.id]) {
			await updatePost(me, id, { status: "PUBLISHED" });
			expect((await postVis(id)).status).toBe("PUBLISHED");
		}
	});

	test("a member's save that overlaps an admin narrowing the page is refused, not saved wider", async () => {
		const alice = await makeUser();
		const sam = await makeUser();
		const page = await makePage(alice.id, "LISTED", "ADMIN");
		await prisma.permission.create({
			data: { userId: sam.id, resourceId: page.id, resourceType: "PAGE", role: "MEMBER" },
		});
		const member = viewer(sam.id, page.id, "MEMBER");
		const draft = await createPost(sam.id, { content: "member", title: "Member", pageId: page.id });
		await updatePost(member, draft.id, { contentVisibility: "UNLISTED" });

		// The admin's setting change holds the lock. Sam's save is checked against Listed, then waits for it.
		let outcome: Promise<unknown> = Promise.resolve();
		await prisma.$transaction(async (tx) => {
			const { contentVisibility: from } = await lockContentSetting(tx, { type: "PAGE", id: page.id });
			outcome = updatePost(member, draft.id, { contentVisibility: "LISTED" }).then(() => null, (err: unknown) => err);
			await new Promise((resolve) => setTimeout(resolve, 300));
			await tx.page.update({ where: { id: page.id }, data: { contentVisibility: "UNLISTED" } });
			await applyContentSettingChange({ type: "PAGE", id: page.id }, from, "UNLISTED", tx);
		});

		const err = await outcome;
		expect(err).toBeInstanceOf(Error);
		expect((err as Error).message).toMatch(/can't be Listed while it's set to Unlisted/);
		expect((await postVis(draft.id)).contentVisibility).toBe("UNLISTED");
	});
});
