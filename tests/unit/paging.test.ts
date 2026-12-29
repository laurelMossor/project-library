import { describe, test, expect, vi } from "vitest";
import { pageAcross, type RowRef, type Segment } from "@/lib/utils/paging";

/** A segment over `n` fake rows named `${name}-0`, `${name}-1`…, recording what was asked of it. */
function fake(name: string, n: number) {
	const take = vi.fn(async (skip: number, count: number): Promise<RowRef[]> =>
		Array.from({ length: Math.max(0, Math.min(count, n - skip)) }, (_, i) => ({ table: "post", id: `${name}-${skip + i}` })));
	const segment: Segment = { count: async () => n, take };
	return { segment, take };
}

const ids = (refs: RowRef[]) => refs.map((r) => r.id);

describe("pageAcross", () => {
	test("an empty collection is one empty page", async () => {
		expect(await pageAcross([fake("a", 0).segment], 1, 12)).toEqual({ refs: [], page: 1, totalPages: 1 });
	});

	test("a page that spans two segments takes the end of one and the start of the next", async () => {
		const a = fake("a", 5);
		const b = fake("b", 5);
		const result = await pageAcross([a.segment, b.segment], 2, 3);
		expect(ids(result.refs)).toEqual(["a-3", "a-4", "b-0"]);
		expect(result.totalPages).toBe(4);
		expect(a.take).toHaveBeenCalledWith(3, 2);
		expect(b.take).toHaveBeenCalledWith(0, 1);
	});

	test("segments before the page are skipped without reading them", async () => {
		const a = fake("a", 4);
		const b = fake("b", 10);
		const result = await pageAcross([a.segment, b.segment], 3, 3);
		expect(ids(result.refs)).toEqual(["b-2", "b-3", "b-4"]);
		expect(a.take).not.toHaveBeenCalled();
	});

	test("a page past the end shows the last page", async () => {
		const result = await pageAcross([fake("a", 25).segment], 5, 12);
		expect(result.page).toBe(3);
		expect(ids(result.refs)).toEqual(["a-24"]);
	});

	test("a page below 1 is page 1", async () => {
		expect((await pageAcross([fake("a", 3).segment], 0, 12)).page).toBe(1);
	});

	test("a deep page is that page", async () => {
		const result = await pageAcross([fake("a", 99 * 12).segment], 99, 12);
		expect(result.page).toBe(99);
		expect(result.refs).toHaveLength(12);
	});
});
