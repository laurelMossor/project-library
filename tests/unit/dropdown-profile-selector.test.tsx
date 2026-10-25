/**
 * The voice picker: picking a profile switches you to it through the nav's `switchProfile` (you look
 * and speak as one profile), and a profile that can't see the content is greyed out with its reason.
 * The active-profile context and the profile tag are mocked.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

const switchProfile = vi.fn().mockResolvedValue(true);
vi.mock("@/lib/contexts/ActiveProfileContext", () => ({
	useActiveProfile: () => ({
		activeEntity: { id: "alice", handle: "alice", displayName: "Alice" },
		currentUser: { id: "alice", handle: "alice", displayName: "Alice" },
		pages: [
			{ id: "guild", handle: "guild", name: "Guild", role: "ADMIN" },
			{ id: "studio", handle: "studio", name: "Studio", role: "EDITOR" },
		],
		fetchPages: vi.fn(),
		activePageId: null,
		switchProfile,
		loading: false,
	}),
}));
vi.mock("@/lib/components/profile/ProfileTag", () => ({
	ProfileTag: ({ entity }: { entity: { name?: string; displayName?: string } }) => <span>{entity.name ?? entity.displayName}</span>,
}));

import { DropdownProfileSelector } from "@/lib/components/profile/DropdownProfileSelector";

beforeEach(() => switchProfile.mockClear());

function open() {
	fireEvent.click(screen.getByRole("button", { expanded: false }));
}

describe("DropdownProfileSelector", () => {
	test("picking a profile switches to it, the same switch the nav uses", () => {
		render(<DropdownProfileSelector label="Commenting as" />);
		open();
		fireEvent.click(screen.getByRole("option", { name: /Guild/ }));
		expect(switchProfile).toHaveBeenCalledWith("guild", undefined);
	});

	test("with beforeSwitch, that profile's write runs before the switch", () => {
		const thunk = vi.fn();
		const beforeSwitch = vi.fn(() => thunk);
		render(<DropdownProfileSelector label="Posting as" value={null} beforeSwitch={beforeSwitch} />);
		open();
		fireEvent.click(screen.getByRole("option", { name: /Studio/ }));
		expect(beforeSwitch).toHaveBeenCalledWith("studio");
		expect(switchProfile).toHaveBeenCalledWith("studio", { before: thunk });
	});

	test("a profile that can't see the content is greyed out with its reason and can't be picked", () => {
		const unavailableReason = (pageId: string | null) => (pageId === "studio" ? "This page can't see this post" : null);
		render(<DropdownProfileSelector label="Commenting as" unavailableReason={unavailableReason} />);
		open();
		const studio = screen.getByRole("option", { name: /Studio/ });
		expect(studio.getAttribute("aria-disabled")).toBe("true");
		expect(studio.textContent).toContain("This page can't see this post");
		fireEvent.click(studio);
		expect(switchProfile).not.toHaveBeenCalled();
		expect(screen.getByRole("option", { name: /Guild/ }).getAttribute("aria-disabled")).toBeNull();
	});

	test("picking the profile you're already on does nothing", () => {
		render(<DropdownProfileSelector label="Commenting as" />);
		open();
		fireEvent.click(screen.getByRole("option", { name: /Alice/ }));
		expect(switchProfile).not.toHaveBeenCalled();
	});
});
