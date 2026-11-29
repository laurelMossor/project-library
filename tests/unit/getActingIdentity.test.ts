/**
 * getActingIdentity reads the cookie and keeps a page only when the caller may still act as it.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/utils/server/prisma", () => ({
	prisma: { user: { findUnique: vi.fn() }, page: { findUnique: vi.fn() } },
}));
vi.mock("@/lib/utils/server/permission", () => ({ canPostAsPage: vi.fn(), getActingRole: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/utils/server/acting-profile", () => ({ readActingPageId: vi.fn() }));

import { getActingIdentity } from "@/lib/utils/server/session";
import { prisma } from "@/lib/utils/server/prisma";
import { getActingRole } from "@/lib/utils/server/permission";
import { auth } from "@/lib/auth";
import { readActingPageId } from "@/lib/utils/server/acting-profile";

const user = { id: "user-1", handle: "alice", displayName: "Alice", avatarImageId: null, avatarImage: null };
const page = { id: "page-1", name: "Makers", handle: "makers", avatarImageId: null, avatarImage: null };

function asUser(userId: string | null, pageId: string | null = null) {
	vi.mocked(auth).mockResolvedValue(userId ? ({ user: { id: userId } } as never) : (null as never));
	vi.mocked(readActingPageId).mockResolvedValue(pageId);
}

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(prisma.user.findUnique).mockResolvedValue(user as never);
	vi.mocked(prisma.page.findUnique).mockResolvedValue(page as never);
	vi.mocked(getActingRole).mockResolvedValue("ADMIN" as never);
});

describe("getActingIdentity", () => {
	test("unauthenticated → both null, no DB calls", async () => {
		asUser(null);
		expect(await getActingIdentity()).toEqual({ currentUser: null, activePage: null });
		expect(prisma.user.findUnique).not.toHaveBeenCalled();
	});

	test("no cookie → your profile, no permission check", async () => {
		asUser("user-1", null);
		const result = await getActingIdentity();
		expect(result.currentUser).toEqual(user);
		expect(result.activePage).toBeNull();
		expect(getActingRole).not.toHaveBeenCalled();
	});

	test("a page you may act as → that page, with your role", async () => {
		asUser("user-1", "page-1");
		const result = await getActingIdentity();
		expect(getActingRole).toHaveBeenCalledWith("user-1", "page-1");
		expect(result.activePage).toEqual({ ...page, role: "ADMIN" });
	});

	test("a page you may not act as → your own profile, page never fetched", async () => {
		asUser("user-1", "page-1");
		vi.mocked(getActingRole).mockResolvedValue(null);
		const result = await getActingIdentity();
		expect(result.activePage).toBeNull();
		expect(prisma.page.findUnique).not.toHaveBeenCalled();
		expect(result.currentUser).toEqual(user);
	});
});
