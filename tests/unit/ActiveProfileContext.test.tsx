/**
 * The acting identity comes from server props. switchProfile is the one action; a lost
 * response refreshes, a refusal does not.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { ReactNode } from "react";
import { ActiveProfileProvider, useActiveProfile } from "@/lib/contexts/ActiveProfileContext";
import type { CardUser, CardPageWithRole } from "@/lib/types/card";
import { switchProfileAction } from "@/lib/actions/session";

const { mockRefresh } = vi.hoisted(() => ({ mockRefresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: mockRefresh }) }));
vi.mock("@/lib/actions/session", () => ({ switchProfileAction: vi.fn() }));

const mockUser: CardUser = { id: "user-1", handle: "alice", displayName: "Alice Doe", avatarImageId: null, avatarImage: null };
const mockPage: CardPageWithRole = { id: "page-1", name: "Makers Guild", handle: "makers-guild", avatarImageId: null, avatarImage: null, role: "ADMIN" };

function renderWithProps(initialCurrentUser: CardUser | null, initialActivePage: CardPageWithRole | null = null) {
	const wrapper = ({ children }: { children: ReactNode }) => (
		<ActiveProfileProvider initialCurrentUser={initialCurrentUser} initialActivePage={initialActivePage}>{children}</ActiveProfileProvider>
	);
	return renderHook(() => useActiveProfile(), { wrapper });
}

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(switchProfileAction).mockResolvedValue({ ok: true, data: undefined });
});

describe("ActiveProfileContext", () => {
	test("personal props → you, with no page", async () => {
		const { result } = renderWithProps(mockUser);
		await waitFor(() => expect(result.current.currentUser).toEqual(mockUser));
		expect(result.current.activeEntity).toEqual(mockUser);
		expect(result.current.activePageId).toBeNull();
		expect(result.current.activeRole).toBeNull();
	});

	test("a page prop → that page, with its role", async () => {
		const { result } = renderWithProps(mockUser, mockPage);
		expect(result.current.activePageId).toBe("page-1");
		expect(result.current.activeEntity).toEqual(mockPage);
		expect(result.current.activeRole).toBe("ADMIN");
	});

	test("switchProfile calls the action and does not refresh on success", async () => {
		const { result } = renderWithProps(mockUser);
		let ok = false;
		await act(async () => { ok = await result.current.switchProfile("page-1", { content: { kind: "post", id: "p1" } }); });
		expect(ok).toBe(true);
		expect(switchProfileAction).toHaveBeenCalledWith({ pageId: "page-1", content: { kind: "post", id: "p1" } });
		expect(mockRefresh).not.toHaveBeenCalled();
	});

	test("a refusal leaves the props alone and does not refresh", async () => {
		vi.mocked(switchProfileAction).mockResolvedValue({ ok: false, error: "forbidden", message: "You cannot act as this page" });
		const { result } = renderWithProps(mockUser);
		let ok = true;
		await act(async () => { ok = await result.current.switchProfile("page-1"); });
		expect(ok).toBe(false);
		expect(result.current.error).toBe("You cannot act as this page");
		expect(result.current.activeEntity).toEqual(mockUser);
		expect(mockRefresh).not.toHaveBeenCalled();
	});

	test("a lost response refreshes", async () => {
		vi.mocked(switchProfileAction).mockResolvedValue({ ok: false, error: "server", message: "Something went wrong. Please try again." });
		const { result } = renderWithProps(mockUser);
		await act(async () => { await result.current.switchProfile("page-1"); });
		expect(mockRefresh).toHaveBeenCalledOnce();
	});
});
