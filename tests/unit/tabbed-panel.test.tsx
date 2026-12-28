/**
 * The tab strip scrolls itself to the selected tab, never the page, and `fitContent` drops the
 * minimum height.
 */
import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TabbedPanel } from "@/lib/components/layout/TabbedPanel";

const TABS = [{ id: "a", label: "Alpha" }, { id: "b", label: "Bravo" }, { id: "c", label: "Charlie" }] as const;
const TAB_WIDTH = 100;
const STRIP_WIDTH = 150;

const stripScroll = vi.fn();
const windowScroll = vi.fn();

beforeEach(() => {
	// jsdom has no layout, so lay the tabs out side by side in a strip that fits one and a half.
	Object.defineProperty(HTMLElement.prototype, "offsetLeft", {
		configurable: true,
		get() { return TABS.findIndex((tab) => tab.id === this.dataset.tabId) * TAB_WIDTH; },
	});
	Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, get: () => TAB_WIDTH });
	Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => STRIP_WIDTH });
	HTMLElement.prototype.scrollTo = stripScroll;
	window.scrollTo = windowScroll;
	// jsdom doesn't define CSS.escape.
	vi.stubGlobal("CSS", { escape: (value: string) => value });
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	stripScroll.mockReset();
	windowScroll.mockReset();
});

const panel = (fitContent = false) => (
	<TabbedPanel topTabs={TABS} leftTabs={[{ id: "me", label: "Me" }]} fitContent={fitContent} renderContent={(_l, top) => <p>{top} content</p>} />
);

describe("TabbedPanel", () => {
	test("selecting a tab past the edge scrolls the strip, not the page", () => {
		render(panel());
		expect(stripScroll).not.toHaveBeenCalled();

		fireEvent.click(screen.getByRole("button", { name: "Charlie" }));
		expect(stripScroll).toHaveBeenCalledWith({ left: 3 * TAB_WIDTH - STRIP_WIDTH, behavior: "smooth" });
		expect(windowScroll).not.toHaveBeenCalled();
	});

	test("fitContent drops the minimum height", () => {
		const { container, rerender } = render(panel());
		expect(container.querySelector(".min-h-96")).not.toBeNull();
		rerender(panel(true));
		expect(container.querySelector(".min-h-96")).toBeNull();
	});
});
