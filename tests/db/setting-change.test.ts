/**
 * A Content Visibility change moves only the posts and events whose visibility matches
 * the old one, for who they're posted as, then copies that onto updates and replies.
 */
import { beforeAll, describe, expect, test, vi } from "vitest";

vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));
import type { ContentVisibility } from "@prisma/client";
import { carryVisibilityOver, type Speaker } from "@/lib/const/content-visibility";
import { prisma } from "@/lib/utils/server/prisma";
import { updateProfileWithCascade } from "@/lib/utils/server/profile-update";
import { resetDatabase } from "../helpers/reset-db";

const VISIBILITIES: ContentVisibility[] = ["LISTED", "UNLISTED", "FOLLOWERS_ONLY"];
const WHEN = new Date("2026-08-01T18:00:00.000Z");

let n = 0;
async function makeUser(contentVisibility: ContentVisibility = "LISTED") {
	n += 1;
	const handle = `set${n}`;
	return prisma.user.create({
		data: {
			email: `${handle}@example.com`,
			passwordHash: "test",
			handle,
			displayName: handle,
			contentVisibility,
			profileVisibility: "PUBLIC",
			emailVerified: new Date(),
		},
		select: { id: true },
	});
}

async function makePage(ownerId: string, contentVisibility: ContentVisibility) {
	n += 1;
	return prisma.page.create({
		data: {
			createdByUserId: ownerId,
			name: `Page ${n}`,
			handle: `page${n}`,
			contentVisibility,
			allowMemberPosts: true,
		},
		select: { id: true },
	});
}

type Row = { id: string; visibility: ContentVisibility; speaker: Speaker; childId: string };

async function seedOn(
	ownerId: string,
	place: { pageId: string | null; asPageId: string | null },
	speaker: Speaker,
): Promise<Row[]> {
	const rows: Row[] = [];
	for (const visibility of VISIBILITIES) {
		for (const status of ["DRAFT", "PUBLISHED"] as const) {
			const post = await prisma.post.create({
				data: {
					userId: ownerId,
					...place,
					content: "post",
					status,
					contentVisibility: visibility,
				},
				select: { id: true },
			});
			const reply = await prisma.post.create({
				data: {
					userId: ownerId,
					...place,
					parentPostId: post.id,
					content: "reply",
					status,
					contentVisibility: visibility,
				},
				select: { id: true },
			});
			const event = await prisma.event.create({
				data: {
					userId: ownerId,
					...place,
					content: "event",
					location: "Here",
					eventDateTime: WHEN,
					status,
					contentVisibility: visibility,
				},
				select: { id: true },
			});
			const update = await prisma.post.create({
				data: {
					userId: ownerId,
					...place,
					eventId: event.id,
					content: "update",
					status,
					contentVisibility: visibility,
				},
				select: { id: true },
			});
			rows.push({ id: post.id, visibility, speaker, childId: reply.id });
			rows.push({ id: event.id, visibility, speaker, childId: update.id });
		}
	}
	return rows;
}

async function vis(id: string, kind: "post" | "event") {
	const row = kind === "post"
		? await prisma.post.findUnique({ where: { id }, select: { contentVisibility: true } })
		: await prisma.event.findUnique({ where: { id }, select: { contentVisibility: true } });
	return row?.contentVisibility;
}

beforeAll(async () => {
	await resetDatabase(process.env.DATABASE_URL!);
});

describe("applyContentSettingChange", () => {
	test("a user and a page, every from and to, both ways of posting, posts and events", async () => {
		for (const from of VISIBILITIES) {
			for (const to of VISIBILITIES) {
				if (from === to) continue;
				const owner = await makeUser(from);
				const personal = await seedOn(owner.id, { pageId: null, asPageId: null }, "PROFILE_ITSELF");
				await updateProfileWithCascade("USER", owner.id, {}, { contentVisibility: to });
				for (const row of personal) {
					const expected = carryVisibilityOver({ visibility: row.visibility, speaker: row.speaker, from, to });
					const post = await prisma.post.findUnique({ where: { id: row.id }, select: { contentVisibility: true } });
					const event = await prisma.event.findUnique({ where: { id: row.id }, select: { contentVisibility: true } });
					expect(post?.contentVisibility ?? event?.contentVisibility).toBe(expected);
					const child = await prisma.post.findUnique({ where: { id: row.childId }, select: { contentVisibility: true } });
					expect(child?.contentVisibility).toBe(expected);
				}

				const host = await makeUser();
				const page = await makePage(host.id, from);
				const asPage = await seedOn(host.id, { pageId: page.id, asPageId: page.id }, "PROFILE_ITSELF");
				const asMember = await seedOn(host.id, { pageId: page.id, asPageId: null }, "PERSON_ON_PAGE");
				await updateProfileWithCascade("PAGE", page.id, {}, { contentVisibility: to });
				for (const row of [...asPage, ...asMember]) {
					const expected = carryVisibilityOver({ visibility: row.visibility, speaker: row.speaker, from, to });
					const post = await prisma.post.findUnique({ where: { id: row.id }, select: { contentVisibility: true } });
					const event = await prisma.event.findUnique({ where: { id: row.id }, select: { contentVisibility: true } });
					expect(post?.contentVisibility ?? event?.contentVisibility).toBe(expected);
					const child = await prisma.post.findUnique({ where: { id: row.childId }, select: { contentVisibility: true } });
					expect(child?.contentVisibility).toBe(expected);
				}
			}
		}
	}, 60_000);

	test("an author's Content Visibility does not touch page content, or the reverse", async () => {
		const author = await makeUser("LISTED");
		const page = await makePage(author.id, "LISTED");
		const personal = await prisma.post.create({
			data: { userId: author.id, content: "mine", contentVisibility: "LISTED", status: "PUBLISHED" },
			select: { id: true },
		});
		const onPage = await prisma.post.create({
			data: { userId: author.id, pageId: page.id, asPageId: page.id, content: "page", contentVisibility: "LISTED", status: "PUBLISHED" },
			select: { id: true },
		});
		await updateProfileWithCascade("USER", author.id, {}, { contentVisibility: "FOLLOWERS_ONLY" });
		expect(await vis(personal.id, "post")).toBe("FOLLOWERS_ONLY");
		expect(await vis(onPage.id, "post")).toBe("LISTED");

		await updateProfileWithCascade("PAGE", page.id, {}, { contentVisibility: "UNLISTED" });
		expect(await vis(personal.id, "post")).toBe("FOLLOWERS_ONLY");
		expect(await vis(onPage.id, "post")).toBe("UNLISTED");
	});

	test("an unchanged Content Visibility changes nothing", async () => {
		const author = await makeUser("LISTED");
		const post = await prisma.post.create({
			data: { userId: author.id, content: "stays", contentVisibility: "LISTED", status: "PUBLISHED" },
			select: { id: true, updatedAt: true },
		});
		await updateProfileWithCascade("USER", author.id, {}, { contentVisibility: "LISTED" });
		const after = await prisma.post.findUnique({ where: { id: post.id }, select: { contentVisibility: true, updatedAt: true } });
		expect(after?.contentVisibility).toBe("LISTED");
		expect(after?.updatedAt.getTime()).toBe(post.updatedAt.getTime());
	});
});
