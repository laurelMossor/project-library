/** A bookmark in the URL names one card's place in its collection's order. */
import { describe, test, expect } from "vitest";
import { decodePosition, encodePosition, type CollectionPosition } from "@/lib/utils/paging";

const at = new Date("2026-12-30T18:04:05.123Z");

describe("encodePosition / decodePosition", () => {
	test("every section and table round-trips, to the millisecond", () => {
		for (const section of ["created", "upcoming", "ended"] as const) {
			for (const table of ["post", "event"] as const) {
				const position: CollectionPosition = { section, at, table, id: "cm1abc_DEF-9" };
				expect(decodePosition(encodePosition(position))).toEqual(position);
			}
		}
	});

	test("reads as section, time, table, id", () => {
		expect(encodePosition({ section: "created", at, table: "post", id: "p1" })).toBe(`c.${at.getTime()}.p.p1`);
	});

	test("anything else is no bookmark", () => {
		const time = at.getTime();
		for (const token of [
			"",
			`c.${time}.p`, // too few parts
			`c.${time}.p.p1.extra`, // too many
			`x.${time}.p.p1`, // unknown section
			`c.${time}.q.p1`, // unknown table
			`c.12ab.p.p1`, // a time that isn't digits
			`c.-5.p.p1`,
			`c.99999999999999999.p.p1`, // seventeen digits
			`c.9000000000000000.p.p1`, // past the latest Date
			`c.${time}.p.p 1`, // an id with other characters
			`c.${time}.p.${"a".repeat(65)}`, // an id longer than 64
		]) {
			expect(decodePosition(token), token).toBeNull();
		}
	});
});
