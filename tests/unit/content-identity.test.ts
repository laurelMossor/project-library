import { describe, test, expect } from "vitest";
import { draftAudience, voiceRef } from "@/lib/utils/content-identity";

describe("voiceRef", () => {
	test("a page voice messages the page", () => {
		expect(voiceRef({ userId: "sam", asPageId: "guild" })).toEqual({ id: "guild", type: "page" });
	});

	test("your own voice messages you, even on a page", () => {
		expect(voiceRef({ userId: "sam", asPageId: null })).toEqual({ id: "sam", type: "user" });
	});
});

describe("draftAudience", () => {
	test("a page-voiced draft names who can see it", () => {
		expect(draftAudience("Secret Workshop")).toBe("Draft — admins and editors of Secret Workshop can see this");
	});

	test("your own draft is only yours", () => {
		expect(draftAudience(null)).toBe("Draft — only you can see this");
	});
});
