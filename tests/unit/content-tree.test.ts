import { describe, test, expect } from "vitest";
import { descendantPostsWhere } from "@/lib/utils/server/content-tree";

describe("descendantPostsWhere", () => {
	test("one post by id: its replies, by the indexed column", () => {
		expect(descendantPostsWhere({ type: "POST", where: { id: "p1" } })).toEqual([{ parentPostId: "p1" }]);
	});

	test("one event by id: its updates and the replies to them, by column", () => {
		expect(descendantPostsWhere({ type: "EVENT", where: { id: "e1" } })).toEqual([
			{ eventId: { in: ["e1"] } },
			{ parentPost: { eventId: { in: ["e1"] } } },
		]);
	});

	test("posts matching a filter: replies through the relation", () => {
		const where = { contentVisibility: "UNLISTED" as const, parentPostId: null };
		expect(descendantPostsWhere({ type: "POST", where })).toEqual([{ parentPost: { is: where } }]);
	});

	test("events matching a filter: the where-clause passes through untouched", () => {
		const where = { OR: [{ pageId: "pg" }], contentVisibility: "UNLISTED" as const };
		const [updates, replies] = descendantPostsWhere({ type: "EVENT", where });
		expect(updates).toEqual({ event: { is: where } });
		expect(replies).toEqual({ parentPost: { is: { event: { is: where } } } });
	});

	test("an id plus another condition is a filter, not a single parent", () => {
		const where = { id: "e1", status: "PUBLISHED" as const };
		expect(descendantPostsWhere({ type: "EVENT", where })[0]).toEqual({ event: { is: where } });
	});
});
