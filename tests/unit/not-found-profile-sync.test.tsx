/**
 * Not found sends a just-synced tab to Explore, and reloads when the profile changes
 * so a hidden page can leave the boundary.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";
import { render } from "@testing-library/react";
import { NotFoundProfileSync } from "@/lib/components/nav-bar/NotFoundProfileSync";
import { markProfileSync } from "@/lib/utils/profile-sync";

const replace = vi.fn();
const reload = vi.fn();
let activePageId: string | null = null;

vi.mock("next/navigation", () => ({
	usePathname: () => "/posts/p1",
	useRouter: () => ({ replace }),
}));
vi.mock("@/lib/contexts/ActiveProfileContext", () => ({
	useActiveProfile: () => ({ activePageId }),
}));

beforeEach(() => {
	replace.mockClear();
	activePageId = null;
	sessionStorage.clear();
	reload.mockClear();
	Object.defineProperty(window, "location", { configurable: true, value: { reload, pathname: "/posts/p1" } });
});

describe("NotFoundProfileSync", () => {
	test("a marked mount goes to Explore", () => {
		markProfileSync("/posts/p1");
		render(<NotFoundProfileSync />);
		expect(replace).toHaveBeenCalledWith("/explore?notice=hidden");
	});

	test("an unmarked mount stays", () => {
		render(<NotFoundProfileSync />);
		expect(replace).not.toHaveBeenCalled();
	});

	test("a profile change marks this page and reloads", () => {
		const { rerender } = render(<NotFoundProfileSync />);
		activePageId = "page-a";
		rerender(<NotFoundProfileSync />);
		expect(reload).toHaveBeenCalledOnce();
		expect(sessionStorage.getItem("prolib:profile-sync")).toContain("/posts/p1");
	});
});
