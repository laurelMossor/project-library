/**
 * Host row copy: "Remove me as a host" on your row, "Remove" on everyone else's.
 * Posted-as PAGE has no button — page admins host through the page.
 */
import { describe, test, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { EventHosts, hostAccessNote } from "@/lib/components/event/EventHosts";
import { rowActionClass } from "@/lib/components/profile/ActionButtons";
import type { EventHostList } from "@/lib/types/event";

vi.mock("@/lib/actions/event", () => ({
	addEventHostAction: vi.fn(),
	removeEventHostAction: vi.fn(),
}));
vi.mock("@/lib/hooks/useAction", () => ({
	useAction: () => ({ run: vi.fn(), pending: false, error: null }),
}));
vi.mock("@/lib/contexts/ActiveProfileContext", () => ({
	useActiveProfile: () => ({ currentUser: { id: "me" } }),
}));
vi.mock("@/lib/components/profile/ProfileTag", () => ({
	ProfileTag: ({
		entity,
		actions,
		trailing,
	}: {
		entity: { name?: string; displayName?: string; handle?: string };
		actions?: ReactNode;
		trailing?: ReactNode;
	}) => (
		<span>
			{entity.displayName ?? entity.name ?? entity.handle}
			{trailing}
			{actions}
		</span>
	),
}));
vi.mock("@/lib/components/search/ProfileSearchDropdown", () => ({
	ProfileSearchDropdown: () => null,
}));

const user = (id: string, name: string) => ({
	id,
	handle: id,
	displayName: name,
	avatarImageId: null,
	avatarImage: null,
});

// Who the event is posted as comes from the event itself (`contentIdentity`), not the host list.
const me = user("me", "Me");
const guild = { id: "guild", name: "Guild", handle: "guild", avatarImageId: null, avatarImage: null };

const postedAsUser: EventHostList = {
	hosts: [{ userId: "sam", user: user("sam", "Sam"), hasHostRow: true }],
};

const postedAsPage: EventHostList = {
	hosts: [
		{ userId: "me", user: user("me", "Me"), hasHostRow: true },
		{ userId: "sam", user: user("sam", "Sam"), hasHostRow: true },
	],
};

describe("EventHosts copy", () => {
	test("your personal posted-as row is Remove me as a host; other hosts are Remove", () => {
		render(<EventHosts eventId="ev1" hosts={postedAsUser} voice={me} canEdit />);
		expect(screen.getByRole("button", { name: "Remove me as a host" })).toBeTruthy();
		expect(screen.getByRole("button", { name: "Remove" })).toBeTruthy();
		expect(screen.queryByRole("button", { name: "Leave" })).toBeNull();
	});

	test("a page-posted event has no button on the page row", () => {
		render(<EventHosts eventId="ev1" hosts={postedAsPage} voice={guild} canEdit />);
		expect(screen.getByRole("button", { name: "Remove me as a host" })).toBeTruthy();
		expect(screen.getByRole("button", { name: "Remove" })).toBeTruthy();
		expect(screen.queryByText("Leave")).toBeNull();
		const pageRow = screen.getByText("Guild").closest("li");
		expect(pageRow?.querySelector("button")).toBeNull();
	});

	test("without edit rights nobody gets a remove button", () => {
		render(<EventHosts eventId="ev1" hosts={postedAsUser} voice={me} canEdit={false} />);
		expect(screen.queryByRole("button", { name: "Remove me as a host" })).toBeNull();
		expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
		expect(screen.queryByRole("button", { name: /Add a host/ })).toBeNull();
	});

	test("the add box says what a new host gets, and that they see a draft", () => {
		render(<EventHosts eventId="ev1" hosts={postedAsUser} voice={me} canEdit isDraft />);
		fireEvent.click(screen.getByRole("button", { name: /Add a host/ }));
		expect(screen.getByText("Hosts can see and edit this event, invite people and post updates. They'll see it even though it's a draft.")).toBeTruthy();
	});
});

describe("hostAccessNote", () => {
	test("names what hosts can do", () => {
		expect(hostAccessNote({})).toBe("Hosts can see and edit this event, invite people and post updates.");
	});

	test("adds that they see a Followers only event", () => {
		expect(hostAccessNote({ lockedVisibilityLabel: "Followers only" })).toBe("Hosts can see and edit this event, invite people and post updates. They'll see it even though it's Followers only.");
	});
});

describe("EventHosts layout", () => {
	test("remove buttons are the red row-action pills", () => {
		render(<EventHosts eventId="ev1" hosts={postedAsUser} voice={me} canEdit />);
		expect(screen.getByRole("button", { name: "Remove me as a host" }).className).toContain(rowActionClass("danger"));
	});

	test("Add a host is an add chip", () => {
		render(<EventHosts eventId="ev1" hosts={postedAsUser} voice={me} canEdit />);
		expect(screen.getByRole("button", { name: "+ Add a host" })).toBeTruthy();
	});

	test("the posted-as host carries the page it sits on", () => {
		render(<EventHosts eventId="ev1" hosts={postedAsUser} voice={me} canEdit={false} placedIn={{ handle: "guild", name: "Guild" }} />);
		expect(screen.getByRole("link", { name: /Guild/ }).getAttribute("href")).toBe("/guild");
	});

	test("a draft hides the posted-as row (the Posting as picker shows it)", () => {
		render(<EventHosts eventId="ev1" hosts={postedAsUser} voice={me} canEdit hidePostedAs />);
		expect(screen.queryByText("Me")).toBeNull();
		expect(screen.getByText("Sam")).toBeTruthy();
	});
});
