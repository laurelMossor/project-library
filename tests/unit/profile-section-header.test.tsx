/**
 * A profile's section heading names whose it is.
 */
import { describe, test, expect, vi, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ProfileSectionHeader } from "@/lib/components/layout/ProfileSectionHeader";

const { active } = vi.hoisted(() => ({ active: { entity: null as unknown } }));

vi.mock("@/lib/contexts/ActiveProfileContext", () => ({
	useActiveProfile: () => ({ activeEntity: active.entity }),
}));
vi.mock("@/lib/components/profile/ProfilePicture", () => ({ ProfilePicture: () => null }));

const heading = () => screen.getByRole("heading", { level: 1 }).textContent;

afterEach(() => {
	cleanup();
	active.entity = null;
});

describe("ProfileSectionHeader", () => {
	test("names a given profile over the one you're on", () => {
		active.entity = { id: "1", handle: "alice", displayName: "Alice Example" };
		render(<ProfileSectionHeader title="Connections" entity={{ id: "2", handle: "guild", name: "Makers Guild" } as never} />);
		expect(heading()).toBe("Makers Guild Connections");
	});

	test("falls back to the profile you're on", () => {
		active.entity = { id: "1", handle: "alice", displayName: "Alice Example" };
		render(<ProfileSectionHeader title="Messages" />);
		expect(heading()).toBe("Alice Example Messages");
	});

	test("shows just the title when signed out", () => {
		render(<ProfileSectionHeader title="Messages" />);
		expect(heading()).toBe("Messages");
	});
});
