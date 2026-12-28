import { describe, test, expect } from "vitest";
import { chunk } from "@/lib/utils/chunk";

describe("chunk", () => {
	test("full runs, then the remainder", () => {
		expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
	});

	test("an exact multiple has no empty tail", () => {
		expect(chunk([1, 2, 3, 4], 2)).toEqual([[1, 2], [3, 4]]);
	});

	test("an empty list gives no runs", () => {
		expect(chunk([], 100)).toEqual([]);
	});

	test("a size below 1 is refused instead of looping forever", () => {
		expect(() => chunk([1], 0)).toThrow();
	});
});
