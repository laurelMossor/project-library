/**
 * Saving Profile Visibility Private saves Followers only and those posts leave Explore.
 * Going back to Public leaves the Content Visibility, and a post that was not on it, alone.
 */
import { beforeAll, describe, expect, test, vi } from "vitest";
import { prisma } from "@/lib/utils/server/prisma";
import { saveMyProfile } from "@/lib/utils/server/profile-update";
import { postsOnExplore } from "@/lib/utils/server/visibility";
import { resetDatabase } from "../helpers/reset-db";

vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));

let n = 0;
async function makeUser(contentVisibility: "LISTED" | "UNLISTED" | "FOLLOWERS_ONLY", profileVisibility: "PUBLIC" | "PRIVATE" = "PUBLIC") {
	n += 1;
	const handle = `settings${n}`;
	return prisma.user.create({
		data: {
			email: `${handle}@example.com`,
			passwordHash: "test",
			handle,
			displayName: handle,
			contentVisibility,
			profileVisibility,
			emailVerified: new Date(),
		},
		select: { id: true },
	});
}

beforeAll(async () => {
	await resetDatabase(process.env.DATABASE_URL!);
});

describe("profile settings", () => {
	test("a listed user who sends only Private is saved Followers only and the post leaves Explore", async () => {
		const user = await makeUser("LISTED");
		const post = await prisma.post.create({
			data: { userId: user.id, content: "public", title: "Leaves explore", status: "PUBLISHED", contentVisibility: "LISTED" },
			select: { id: true },
		});
		const saved = await saveMyProfile("USER", user.id, { fields: { profileVisibility: "PRIVATE" } });
		expect(saved.ok).toBe(true);
		const stored = await prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { contentVisibility: true, profileVisibility: true } });
		expect(stored).toEqual({ profileVisibility: "PRIVATE", contentVisibility: "FOLLOWERS_ONLY" });
		const moved = await prisma.post.findUniqueOrThrow({ where: { id: post.id }, select: { contentVisibility: true } });
		expect(moved.contentVisibility).toBe("FOLLOWERS_ONLY");
		const onExplore = await prisma.post.findMany({ where: { ...postsOnExplore(), id: post.id }, select: { id: true } });
		expect(onExplore).toEqual([]);
	});

	test("the same for a page", async () => {
		const owner = await makeUser("LISTED");
		const page = await prisma.page.create({
			data: { createdByUserId: owner.id, name: "Settings page", handle: `settingspage${n}`, contentVisibility: "LISTED", profileVisibility: "PUBLIC" },
			select: { id: true },
		});
		const post = await prisma.post.create({
			data: { userId: owner.id, pageId: page.id, asPageId: page.id, content: "page", title: "Page leaves", status: "PUBLISHED", contentVisibility: "LISTED" },
			select: { id: true },
		});
		const saved = await saveMyProfile("PAGE", page.id, { fields: { profileVisibility: "PRIVATE" } }, { allowManageChange: true });
		expect(saved.ok).toBe(true);
		const stored = await prisma.page.findUniqueOrThrow({ where: { id: page.id }, select: { contentVisibility: true } });
		expect(stored.contentVisibility).toBe("FOLLOWERS_ONLY");
		const moved = await prisma.post.findUniqueOrThrow({ where: { id: post.id }, select: { contentVisibility: true } });
		expect(moved.contentVisibility).toBe("FOLLOWERS_ONLY");
	});

	test("going back to Public leaves the Content Visibility and a listed post that was set on purpose", async () => {
		const user = await makeUser("UNLISTED");
		const event = await prisma.event.create({
			data: {
				userId: user.id,
				content: "on purpose",
				title: "Stays listed",
				location: "Here",
				eventDateTime: new Date("2027-06-01T18:00:00.000Z"),
				status: "PUBLISHED",
				contentVisibility: "LISTED",
			},
			select: { id: true },
		});
		await saveMyProfile("USER", user.id, { fields: { profileVisibility: "PRIVATE" } });
		await saveMyProfile("USER", user.id, { fields: { profileVisibility: "PUBLIC" } });
		const stored = await prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { profileVisibility: true, contentVisibility: true } });
		expect(stored).toEqual({ profileVisibility: "PUBLIC", contentVisibility: "FOLLOWERS_ONLY" });
		const kept = await prisma.event.findUniqueOrThrow({ where: { id: event.id }, select: { contentVisibility: true } });
		expect(kept.contentVisibility).toBe("LISTED");
	});
});
