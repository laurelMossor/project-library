import { describe, test, expect } from "vitest";
import { draftAudience, publishRefusedHint, voiceRef } from "@/lib/utils/content-identity";

describe("voiceRef", () => {
	test("a page voice messages the page", () => {
		expect(voiceRef({ userId: "sam", asPageId: "guild" })).toEqual({ id: "guild", type: "page" });
	});

	test("your own voice messages you, even on a page", () => {
		expect(voiceRef({ userId: "sam", asPageId: null })).toEqual({ id: "sam", type: "user" });
	});
});

describe("draftAudience", () => {
	test("a page-voiced post draft names who can see it", () => {
		expect(draftAudience("post", "Secret Workshop")).toBe("Draft — admins and editors of Secret Workshop can see this");
	});

	test("your own post draft is only yours", () => {
		expect(draftAudience("post", null)).toBe("Draft — only you can see this");
	});

	test("a personal event draft is seen by its hosts, not only the viewer", () => {
		expect(draftAudience("event", null)).toBe("Draft — only hosts can see this");
	});

	test("a page-voiced event draft names its hosts and the page", () => {
		expect(draftAudience("event", "Secret Workshop")).toBe("Draft — hosts and admins and editors of Secret Workshop can see this");
	});
});

describe("publishRefusedHint", () => {
	test("says who can publish, so the host has someone to ask", () => {
		expect(publishRefusedHint("Guild")).toBe("Only people who can post on Guild can publish this. Ask an admin or editor of Guild.");
	});
});
