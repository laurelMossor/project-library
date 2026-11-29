import { describe, expect, test } from "vitest";
import { draftPlacement } from "@/lib/utils/draft-placement";
import { NEW_IN_OWN_PROFILE } from "@/lib/const/routes";

// You speak as the profile you're on: the voice comes from the (verified) acting page, never the target.
describe("draftPlacement", () => {
	test("with no target, the profile you're on speaks", () => {
		expect(draftPlacement(null, null)).toEqual({ asPageId: null, pageId: null });
		expect(draftPlacement(null, "page-1")).toEqual({ asPageId: "page-1", pageId: null });
	});

	test("acting as a page, starting from that page → the page speaks", () => {
		expect(draftPlacement("page-1", "page-1")).toEqual({ asPageId: "page-1", pageId: null });
	});

	test("acting as a page, starting anywhere else → refused (switch profile first)", () => {
		expect(draftPlacement(NEW_IN_OWN_PROFILE, "page-1")).toBeNull();
		expect(draftPlacement("page-2", "page-1")).toBeNull();
	});

	test("on your own profile: your profile, or a page in your own voice", () => {
		expect(draftPlacement(NEW_IN_OWN_PROFILE, null)).toEqual({ asPageId: null, pageId: null });
		expect(draftPlacement("page-1", null)).toEqual({ asPageId: null, pageId: "page-1" });
	});
});
