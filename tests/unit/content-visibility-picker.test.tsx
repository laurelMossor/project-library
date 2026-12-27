/**
 * The draft picker: groups, the profile's Content Visibility marked default,
 * options a member post can't use, and a choice the new place doesn't allow
 * shown as the most it allows.
 */
import { describe, expect, test, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ContentVisibilityPicker } from "@/lib/components/visibility/ContentVisibilityPicker";

vi.mock("@/lib/components/tooltip/TellMeMore", () => ({ TellMeMore: () => null }));

const page = { type: "PAGE" as const, name: "Guild", contentSetting: "UNLISTED" as const };

describe("ContentVisibilityPicker", () => {
	test("groups public and private, and marks the page's Content Visibility", () => {
		render(
			<ContentVisibilityPicker
				value="LISTED"
				onChange={() => {}}
				postedOn={{ type: "PAGE", name: "Guild", contentSetting: "LISTED" }}
				speaker="PROFILE_ITSELF"
			/>,
		);
		fireEvent.click(screen.getByRole("button", { name: "Listed" }));
		expect(screen.getByText("Public")).toBeTruthy();
		expect(screen.getByText("Private")).toBeTruthy();
		expect(screen.getByText("Listed (default)")).toBeTruthy();
		expect(screen.getByText("Anyone. Shows on Explore and Guild.")).toBeTruthy();
	});

	test("greys out a member post that would reach more people than the page allows", () => {
		const onChange = vi.fn();
		render(
			<ContentVisibilityPicker value="UNLISTED" onChange={onChange} postedOn={page} speaker="PERSON_ON_PAGE" />,
		);
		fireEvent.click(screen.getByRole("button", { name: "Unlisted" }));
		expect(screen.getByText("Guild is set to Unlisted.")).toBeTruthy();
		const listed = screen.getByRole("radio", { name: /Listed/ });
		expect(listed).toHaveProperty("disabled", true);
		fireEvent.click(listed);
		expect(onChange).not.toHaveBeenCalled();
	});

	test("an event draft offers invite only", () => {
		render(
			<ContentVisibilityPicker
				value="LISTED"
				onChange={() => {}}
				postedOn={{ type: "USER", name: "Ana", contentSetting: "LISTED" }}
				speaker="PROFILE_ITSELF"
				kind="event"
			/>,
		);
		fireEvent.click(screen.getByRole("button", { name: "Listed" }));
		expect(screen.getByRole("radio", { name: /Invite only/ })).toBeTruthy();
	});

	test("a post draft does not offer invite only", () => {
		render(
			<ContentVisibilityPicker
				value="LISTED"
				onChange={() => {}}
				postedOn={{ type: "USER", name: "Ana", contentSetting: "LISTED" }}
				speaker="PROFILE_ITSELF"
			/>,
		);
		fireEvent.click(screen.getByRole("button", { name: "Listed" }));
		expect(screen.queryByRole("radio", { name: /Invite only/ })).toBeNull();
	});

	test("a listed choice on a followers-only page shows as followers only", () => {
		render(
			<ContentVisibilityPicker
				value="LISTED"
				onChange={() => {}}
				postedOn={{ type: "PAGE", name: "Guild", contentSetting: "FOLLOWERS_ONLY" }}
				speaker="PERSON_ON_PAGE"
			/>,
		);
		expect(screen.getByRole("button", { name: "Followers only" })).toBeTruthy();
		expect(screen.queryByRole("button", { name: "Listed" })).toBeNull();
	});
});
