/**
 * Content Visibility on a profile: groups, one option when Private, and the move notices.
 */
import type { ComponentProps } from "react";
import { describe, expect, test } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { InlineEditSession } from "@/lib/components/inline-editable/InlineEditSession";
import { moveNotice, shownVisibilityFields, VisibilityField } from "@/lib/components/visibility/VisibilityField";

function renderField(props: Partial<ComponentProps<typeof VisibilityField>> = {}) {
	return render(
		<InlineEditSession resource={{}} onSave={async () => {}} canEdit footer="none">
			<VisibilityField
				profileSectionTitle="Profile Visibility"
				contentSectionTitle="Content Visibility"
				profile={{ type: "USER", name: "Sam", profileVisibility: "PUBLIC", contentVisibility: "LISTED" }}
				{...props}
			/>
		</InlineEditSession>,
	);
}

describe("shownVisibilityFields", () => {
	test("sending only Private also sends Followers only, which is what the form shows", () => {
		expect(shownVisibilityFields(
			{ profileVisibility: "PUBLIC", contentVisibility: "UNLISTED" },
			{ profileVisibility: "PRIVATE" },
		)).toEqual({ profileVisibility: "PRIVATE", contentVisibility: "FOLLOWERS_ONLY" });
	});

	test("going back to Public sends the content choice that was never overwritten", () => {
		expect(shownVisibilityFields(
			{ profileVisibility: "PUBLIC", contentVisibility: "UNLISTED" },
			{ profileVisibility: "PUBLIC" },
		)).toEqual({ profileVisibility: "PUBLIC", contentVisibility: "UNLISTED" });
	});

	test("a save that doesn't touch visibility sends neither field", () => {
		expect(shownVisibilityFields(
			{ profileVisibility: "PUBLIC", contentVisibility: "LISTED" },
			{ bio: "Hello" },
		)).toEqual({ bio: "Hello" });
	});
});

describe("moveNotice", () => {
	test("a page narrowing from Listed also names the Unlisted member posts", () => {
		expect(moveNotice({ profileType: "PAGE", isPrivate: false, from: "LISTED", to: "FOLLOWERS_ONLY" }))
			.toBe("Posts and events that are Listed will become Followers only. Member posts that are Unlisted will also become Followers only.");
	});

	test("a page going private says the same about member posts", () => {
		expect(moveNotice({ profileType: "PAGE", isPrivate: true, from: "LISTED", to: "FOLLOWERS_ONLY" }))
			.toBe("Your Listed posts and events will become Followers only. Member posts that are Unlisted will also become Followers only.");
	});

	test("no member sentence when only matching posts move, or for a person", () => {
		expect(moveNotice({ profileType: "PAGE", isPrivate: false, from: "LISTED", to: "UNLISTED" }))
			.toBe("Posts and events that are Listed will become Unlisted.");
		expect(moveNotice({ profileType: "PAGE", isPrivate: false, from: "UNLISTED", to: "FOLLOWERS_ONLY" }))
			.toBe("Posts and events that are Unlisted will become Followers only.");
		expect(moveNotice({ profileType: "USER", isPrivate: false, from: "LISTED", to: "FOLLOWERS_ONLY" }))
			.toBe("Posts and events that are Listed will become Followers only.");
	});

	test("nothing when the setting stays", () => {
		expect(moveNotice({ profileType: "PAGE", isPrivate: false, from: "LISTED", to: "LISTED" })).toBeNull();
	});
});

describe("VisibilityField", () => {
	test("groups the public visibilities and the private one", () => {
		renderField();
		expect(screen.getAllByText("Public").length).toBeGreaterThan(0);
		expect(screen.getAllByText("Private").length).toBeGreaterThan(0);
		expect(screen.getByText("Anyone. Shows on Explore and your profile.")).toBeTruthy();
		expect(document.querySelectorAll('input[name="contentVisibility"]')).toHaveLength(3);
	});

	test("a private profile has one content option, Followers only", () => {
		renderField({ profile: { type: "USER", name: "Sam", profileVisibility: "PRIVATE", contentVisibility: "FOLLOWERS_ONLY" } });
		expect(document.querySelectorAll('input[name="contentVisibility"]')).toHaveLength(1);
		expect(screen.getByText("Followers only")).toBeTruthy();
	});

	test("changing the content setting says which posts move", () => {
		renderField();
		fireEvent.click(document.querySelector('input[name="contentVisibility"][value="UNLISTED"]')!);
		expect(screen.getByText("Posts and events that are Listed will become Unlisted.")).toBeTruthy();
	});

	test("going private says posts become followers only", () => {
		renderField();
		fireEvent.click(document.querySelector('input[name="profileVisibility"][value="PRIVATE"]')!);
		expect(screen.getByText("Your Listed posts and events will become Followers only.")).toBeTruthy();
	});

	test("setup and a new page show no move notice", () => {
		renderField({ showMoveNotice: false });
		fireEvent.click(document.querySelector('input[name="profileVisibility"][value="PRIVATE"]')!);
		expect(screen.queryByText(/will become/)).toBeNull();
	});
});
