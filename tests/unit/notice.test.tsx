/**
 * The strip under the nav: it hides after 10 seconds or on dismiss, and an error is red.
 */
import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Notice } from "@/lib/components/ui/Notice";

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	vi.useRealTimers();
});

describe("Notice", () => {
	test("hides after 10 seconds", () => {
		render(<Notice>Gone soon</Notice>);
		expect(screen.getByRole("status").textContent).toContain("Gone soon");
		act(() => vi.advanceTimersByTime(10_000));
		expect(screen.queryByRole("status")).toBeNull();
	});

	test("hides on dismiss", () => {
		render(<Notice>Still here</Notice>);
		fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
		expect(screen.queryByRole("status")).toBeNull();
	});

	test("durationMs null stays up", () => {
		render(<Notice durationMs={null}>Stays</Notice>);
		act(() => vi.advanceTimersByTime(10_000));
		expect(screen.getByRole("status").textContent).toContain("Stays");
	});

	test("an error is red and announced immediately", () => {
		render(<Notice tone="error">No permission</Notice>);
		const alert = screen.getByRole("alert");
		expect(alert.className).toContain("bg-red-50");
		expect(alert.textContent).toContain("No permission");
	});
});