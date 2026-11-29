/**
 * The mark Not found reads to tell a sync apart from a typed visit.
 */
import { describe, test, expect, beforeEach, afterEach, vi } from "vitest";
import { markProfileSync, takeProfileSync } from "@/lib/utils/profile-sync";

beforeEach(() => {
	sessionStorage.clear();
	vi.useFakeTimers();
	vi.setSystemTime(new Date("2026-11-28T12:00:00Z"));
});

afterEach(() => {
	vi.useRealTimers();
});

describe("profile sync marker", () => {
	test("the same path within 30 seconds matches, and the mark is removed", () => {
		markProfileSync("/posts/p1");
		expect(takeProfileSync("/posts/p1")).toBe(true);
		expect(takeProfileSync("/posts/p1")).toBe(false);
	});

	test("a different path does not match, and the mark is still removed", () => {
		markProfileSync("/posts/p1");
		expect(takeProfileSync("/events/e1")).toBe(false);
		expect(takeProfileSync("/posts/p1")).toBe(false);
	});

	test("an expired mark does not match", () => {
		markProfileSync("/posts/p1");
		vi.advanceTimersByTime(30_000);
		expect(takeProfileSync("/posts/p1")).toBe(false);
	});
});
