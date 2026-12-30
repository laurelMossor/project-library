/**
 * Every collection's server page loads through `loadCollectionPage`: a search or topic filter
 * counts against one limit, a plain page never does, and a failed read is a message in place of
 * results instead of an error screen.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/utils/server/prisma", () => ({
	prisma: {
		post: { findMany: vi.fn() },
		event: { findMany: vi.fn(), findFirst: vi.fn() },
		$queryRaw: vi.fn(),
	},
}));
vi.mock("@/lib/utils/server/rate-limit", () => ({ isRateLimited: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));
vi.mock("@/lib/utils/server/storage", () => ({ removeStoragePaths: vi.fn() }));

import { notFound } from "next/navigation";
import { LOAD_FAILED_MESSAGE, loadCollectionPage, SEARCH_BUSY_MESSAGE } from "@/lib/utils/server/collection";
import { isRateLimited } from "@/lib/utils/server/rate-limit";
import { prisma } from "@/lib/utils/server/prisma";
import { UNAUTHED_VIEWER } from "@/lib/utils/server/visibility";
import { parseFilterParams } from "@/lib/utils/collection-filters";

const EXPLORE = { type: "EXPLORE" } as const;
const load = (raw: Record<string, string> = {}) => loadCollectionPage(EXPLORE, UNAUTHED_VIEWER, parseFilterParams(raw));

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(prisma.post.findMany).mockResolvedValue([]);
	vi.mocked(prisma.event.findMany).mockResolvedValue([]);
	vi.mocked(prisma.event.findFirst).mockResolvedValue(null);
	vi.mocked(prisma.$queryRaw).mockResolvedValue([]);
	vi.mocked(isRateLimited).mockResolvedValue(false);
});

describe("loadCollectionPage", () => {
	test("over the limit, a search or topic filter runs no query and says why", async () => {
		vi.mocked(isRateLimited).mockResolvedValue(true);
		for (const [raw, asked] of [
			[{ search: "zine" }, { search: "zine" }],
			[{ tags: "wood" }, { tags: ["wood"] }],
		] as const) {
			const { data, unavailableMessage } = await load(raw);
			expect(unavailableMessage).toBe(SEARCH_BUSY_MESSAGE);
			expect(data).toMatchObject({ items: [], previous: null, next: null, hasLocationData: false, pinnedCount: null });
			expect(data.query).toMatchObject(asked);
		}
		expect(isRateLimited).toHaveBeenCalledWith(expect.any(Headers), "collection-search", expect.objectContaining({ maxRequests: 60 }));
		expect(prisma.post.findMany).not.toHaveBeenCalled();
		expect(prisma.event.findMany).not.toHaveBeenCalled();
	});

	test("a page with no search and no topic is never counted, however deep", async () => {
		vi.mocked(isRateLimited).mockResolvedValue(true);
		const { data, unavailableMessage } = await load({ page: "40", after: `c.${Date.now()}.p.p1` });
		expect(isRateLimited).not.toHaveBeenCalled();
		expect(unavailableMessage).toBeUndefined();
		expect(prisma.post.findMany).toHaveBeenCalled();
		// Nothing past the bookmark: page 1.
		expect(data.query).toMatchObject({ page: 1, cursor: null });
	});

	test("a search under the limit reads the page", async () => {
		const { unavailableMessage } = await load({ search: "zine" });
		expect(isRateLimited).toHaveBeenCalledTimes(1);
		expect(unavailableMessage).toBeUndefined();
		expect(prisma.post.findMany).toHaveBeenCalled();
	});

	test("a failed read is a message where the results would be, and is logged", async () => {
		const logged = vi.spyOn(console, "error").mockImplementation(() => {});
		vi.mocked(prisma.post.findMany).mockRejectedValue(new Error("connection reset"));
		const { data, unavailableMessage } = await load({ type: "post" });
		expect(unavailableMessage).toBe(LOAD_FAILED_MESSAGE);
		expect(data).toMatchObject({ items: [], previous: null, next: null });
		expect(data.query.collectionType).toBe("post");
		expect(logged).toHaveBeenCalledWith("[collection] page failed", expect.any(Error));
		logged.mockRestore();
	});

	test("Next's own not-found passes through", async () => {
		vi.mocked(prisma.post.findMany).mockImplementation(() => notFound());
		await expect(load()).rejects.toHaveProperty("digest", expect.stringContaining("404"));
	});
});
