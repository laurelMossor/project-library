import { describe, test, expect } from "vitest";
import { assignGoingStatus, choosePromotions, fitsAtCapacity, partySize, plusOneBlocked } from "@/lib/utils/waitlist";

describe("partySize / fitsAtCapacity", () => {
	test("a party is the person plus their plus-ones", () => {
		expect(partySize(0)).toBe(1);
		expect(partySize(1)).toBe(2);
	});

	test("null capacity always fits", () => {
		expect(fitsAtCapacity(null, 100, 3)).toBe(true);
	});

	test("a party that would go over does not fit", () => {
		expect(fitsAtCapacity(2, 1, 1)).toBe(true);
		expect(fitsAtCapacity(2, 1, 2)).toBe(false);
		expect(fitsAtCapacity(2, 2, 1)).toBe(false);
	});
});

describe("assignGoingStatus", () => {
	test("fits → Going", () => {
		expect(assignGoingStatus({ capacity: 10, headExcludingSelf: 3, party: 2 })).toEqual({ status: "GOING" });
		expect(assignGoingStatus({ capacity: null, headExcludingSelf: 99, party: 2 })).toEqual({ status: "GOING" });
	});

	test("does not fit and is not already Going → Waitlist", () => {
		expect(assignGoingStatus({ capacity: 2, headExcludingSelf: 2, party: 1 })).toEqual({ status: "WAITLIST" });
		expect(assignGoingStatus({
			existingStatus: "MAYBE",
			capacity: 1,
			headExcludingSelf: 1,
			party: 1,
		})).toEqual({ status: "WAITLIST" });
		expect(assignGoingStatus({
			existingStatus: "WAITLIST",
			capacity: 1,
			headExcludingSelf: 1,
			party: 1,
		})).toEqual({ status: "WAITLIST" });
	});

	test("already Going, plus-one that does not fit → refused (stay Going)", () => {
		expect(assignGoingStatus({
			existingStatus: "GOING",
			capacity: 2,
			headExcludingSelf: 1,
			party: 2,
		})).toEqual({ error: "There's no room for a plus-one." });
	});
});

describe("choosePromotions — first in line who fits", () => {
	test("promotes everyone when there is no limit", () => {
		expect(choosePromotions([{ id: "a", party: 2 }, { id: "b", party: 1 }], null, 0).map((r) => r.id))
			.toEqual(["a", "b"]);
	});

	test("skips a party that does not fit and takes the next one that does", () => {
		const waiting = [
			{ id: "two", party: 2 },
			{ id: "one", party: 1 },
			{ id: "also-one", party: 1 },
		];
		expect(choosePromotions(waiting, 1, 0).map((r) => r.id)).toEqual(["one"]);
	});

	test("promotes several as long as they fit in order", () => {
		const waiting = [
			{ id: "a", party: 1 },
			{ id: "b", party: 1 },
			{ id: "c", party: 1 },
		];
		expect(choosePromotions(waiting, 5, 3).map((r) => r.id)).toEqual(["a", "b"]);
	});

	test("promotes nobody when the event is still full", () => {
		expect(choosePromotions([{ id: "a", party: 1 }], 2, 2)).toEqual([]);
	});
});

describe("plusOneBlocked", () => {
	test("one spot left: someone not yet Going can't bring a +1", () => {
		expect(plusOneBlocked(null, 1)).toBe(true);
		expect(plusOneBlocked("MAYBE", 1)).toBe(true);
	});

	test("already Going, room for two, no limit, or full (they'll wait): not blocked", () => {
		expect(plusOneBlocked("GOING", 1)).toBe(false);
		expect(plusOneBlocked(null, 2)).toBe(false);
		expect(plusOneBlocked(null, null)).toBe(false);
		expect(plusOneBlocked(null, 0)).toBe(false);
	});
});
