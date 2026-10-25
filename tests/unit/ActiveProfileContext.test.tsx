/**
 * Tests for ActiveProfileContext / useActiveProfile
 *
 * The acting identity is seeded from server props (initialCurrentUser / initialActivePage)
 * and re-synced when those props change — this is how a router.refresh() after an avatar/
 * profile edit reaches the nav. switchProfile changes the session through NextAuth's update()
 * (the one door; its jwt callback checks the role) and then refreshes once. fetch, the router,
 * and next-auth/react are mocked — no network or session required.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { ReactNode } from "react";
import { ActiveProfileProvider, useActiveProfile } from "@/lib/contexts/ActiveProfileContext";
import type { CardUser, CardPageWithRole } from "@/lib/types/card";
import { useSession } from "next-auth/react";

const { mockRefresh } = vi.hoisted(() => ({ mockRefresh: vi.fn() }));
vi.mock("next-auth/react", () => ({ useSession: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: mockRefresh }) }));

// NextAuth's session update: by default the `jwt` callback accepts the requested page and the
// returned session names it. A test that wants a refusal returns the old page instead.
const mockUpdateSession = vi.fn(async (data?: { activePageId?: string | null }) => ({
  user: { id: "user-1", activePageId: data?.activePageId ?? null },
}));

// Minimal shapes — only fields the context reads
const mockUser: CardUser = { id: "user-1", handle: "alice", displayName: "Alice Doe", avatarImageId: null, avatarImage: null };
const mockPage: CardPageWithRole = { id: "page-1", name: "Makers Guild", handle: "makers-guild", avatarImageId: null, avatarImage: null, role: "ADMIN" };

/**
 * Render the hook inside a provider whose props can be changed between renders
 * (simulating the layout re-running getActingIdentity on router.refresh()).
 */
function renderWithProps(initialCurrentUser: CardUser | null, initialActivePage: CardPageWithRole | null = null) {
  let props = { initialCurrentUser, initialActivePage };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ActiveProfileProvider {...props}>{children}</ActiveProfileProvider>
  );
  const utils = renderHook(() => useActiveProfile(), { wrapper });
  const setProps = (p: Partial<typeof props>) => {
    props = { ...props, ...p };
    utils.rerender();
  };
  return { ...utils, setProps };
}

function mockSession(activePageId: string | null = null) {
  vi.mocked(useSession).mockReturnValue({
    data: { user: { id: "user-1", activePageId } },
    update: mockUpdateSession,
    status: "authenticated",
  } as any);
}

/** Build a minimal Response-like mock for global.fetch */
function fetchOk(data: unknown) {
  return Promise.resolve({ ok: true, json: () => Promise.resolve(data) } as Response);
}

// ---------------------------------------------------------------------------
describe("ActiveProfileContext", () => {
  beforeEach(() => vi.clearAllMocks());

  // -- Identity resolution from props --------------------------------------

  test("no client session but server still has a user → identity is kept (a refetch can drop the id)", async () => {
    vi.mocked(useSession).mockReturnValue({ data: null, update: mockUpdateSession, status: "unauthenticated" } as any);
    const { result } = renderWithProps(mockUser); // prop present, client session momentarily gone
    await waitFor(() => expect(result.current.currentUser).toEqual(mockUser));
    expect(result.current.activeEntity).toEqual(mockUser);
  });

  test("no client session and no server user (real logout) → currentUser and activeEntity are null", async () => {
    vi.mocked(useSession).mockReturnValue({ data: null, update: mockUpdateSession, status: "unauthenticated" } as any);
    const { result } = renderWithProps(null);
    await waitFor(() => expect(result.current.currentUser).toBeNull());
    expect(result.current.activeEntity).toBeNull();
  });

  test("logout re-render (server prop goes null, no session) → identity clears", async () => {
    mockSession(null);
    const { result, setProps } = renderWithProps(mockUser);
    await waitFor(() => expect(result.current.currentUser).toEqual(mockUser));

    vi.mocked(useSession).mockReturnValue({ data: null, update: mockUpdateSession, status: "unauthenticated" } as any);
    act(() => setProps({ initialCurrentUser: null }));

    await waitFor(() => expect(result.current.currentUser).toBeNull());
    expect(result.current.activeEntity).toBeNull();
  });

  test("session with no activePageId → activeEntity resolves to the seeded currentUser", async () => {
    mockSession(null);
    const { result } = renderWithProps(mockUser);
    await waitFor(() => expect(result.current.currentUser).toEqual(mockUser));
    expect(result.current.activeEntity).toEqual(mockUser);
    expect(result.current.activePageId).toBeNull();
    expect(result.current.activeRole).toBeNull();
  });

  test("session with activePageId → activeEntity resolves to the seeded active page", async () => {
    mockSession("page-1");
    const { result } = renderWithProps(mockUser, mockPage);
    await waitFor(() => expect(result.current.activeEntity).toEqual(mockPage));
    expect(result.current.activePageId).toBe("page-1");
    expect(result.current.activeRole).toBe("ADMIN");
  });

  test("stale/forbidden activePageId (no page prop) → nav falls back to personal, never blank", async () => {
    mockSession("page-gone"); // session claims a page, but server couldn't resolve it → prop null
    const { result } = renderWithProps(mockUser, null);
    await waitFor(() => expect(result.current.activeEntity).toEqual(mockUser));
    expect(result.current.activePageId).toBeNull();
  });

  // -- The bug fix: a fresh prop (router.refresh) updates the nav identity ---

  test("updated currentUser prop propagates to currentUser + activeEntity (the avatar-refresh path)", async () => {
    mockSession(null);
    const { result, setProps } = renderWithProps(mockUser);
    await waitFor(() => expect(result.current.currentUser).toEqual(mockUser));

    // Simulate router.refresh() → layout re-runs getActingIdentity → new prop with a new avatar
    const updated: CardUser = { ...mockUser, avatarImageId: "img-9", avatarImage: { url: "https://cdn/new.png" } };
    act(() => setProps({ initialCurrentUser: updated }));

    await waitFor(() => expect(result.current.currentUser).toEqual(updated));
    expect(result.current.activeEntity).toEqual(updated);
  });

  test("updated active page prop propagates to activeEntity while acting as that page", async () => {
    mockSession("page-1");
    const { result, setProps } = renderWithProps(mockUser, mockPage);
    await waitFor(() => expect(result.current.activeEntity).toEqual(mockPage));

    const updatedPage: CardPageWithRole = { ...mockPage, avatarImageId: "img-p", avatarImage: { url: "https://cdn/page.png" } };
    act(() => setProps({ initialActivePage: updatedPage }));

    await waitFor(() => expect(result.current.activeEntity).toEqual(updatedPage));
  });

  // -- switchProfile: NextAuth's session update is the one door, then one refresh ---------

  test("switchProfile(pageId) → updates the session to that page, sets activeEntity, refreshes once", async () => {
    mockSession(null);
    global.fetch = vi.fn().mockReturnValueOnce(fetchOk(mockPage)); // fetch page after switch

    const { result } = renderWithProps(mockUser);
    await waitFor(() => expect(result.current.currentUser).toEqual(mockUser));

    await act(async () => { await result.current.switchProfile("page-1"); });

    expect(mockUpdateSession).toHaveBeenCalledWith({ activePageId: "page-1" });
    expect(result.current.activeEntity).toEqual(mockPage);
    expect(result.current.error).toBeNull();
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  test("switchProfile(pageId) refused by the jwt callback → error, nav unchanged, no refresh", async () => {
    mockSession(null);
    mockUpdateSession.mockResolvedValueOnce({ user: { id: "user-1", activePageId: null } }); // kept the old profile

    const { result } = renderWithProps(mockUser);
    await waitFor(() => expect(result.current.currentUser).toEqual(mockUser));

    let switched = true;
    await act(async () => { switched = await result.current.switchProfile("page-1"); });

    expect(switched).toBe(false);
    expect(result.current.error).toBe("You cannot act as this page");
    expect(result.current.activeEntity).toEqual(mockUser);
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  test("switchProfile(null) → updates the session to personal, resets activeEntity to currentUser", async () => {
    mockSession("page-1");

    const { result } = renderWithProps(mockUser, mockPage);
    await waitFor(() => expect(result.current.activeEntity).toEqual(mockPage));

    await act(async () => { await result.current.switchProfile(null); });

    expect(mockUpdateSession).toHaveBeenCalledWith({ activePageId: null });
    expect(result.current.activeEntity).toEqual(mockUser);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  test("switchProfile(pageId, { before }) → the write lands first, then the session switches", async () => {
    mockSession(null);
    const order: string[] = [];
    const before = vi.fn(async () => { order.push("write"); return { ok: true as const, data: undefined }; });
    mockUpdateSession.mockImplementationOnce(async (data?: { activePageId?: string | null }) => {
      order.push("switch");
      return { user: { id: "user-1", activePageId: data?.activePageId ?? null } };
    });
    global.fetch = vi.fn().mockReturnValueOnce(fetchOk(mockPage));

    const { result } = renderWithProps(mockUser);
    await waitFor(() => expect(result.current.currentUser).toEqual(mockUser));

    await act(async () => { await result.current.switchProfile("page-1", { before }); });

    expect(order).toEqual(["write", "switch"]);
    expect(result.current.activeEntity).toEqual(mockPage);
  });

  test("switchProfile(pageId, { before }) where the write is refused → no switch, error shown", async () => {
    mockSession(null);
    const before = vi.fn(async () => ({ ok: false as const, error: "forbidden" as const, message: "You cannot act as this page" }));

    const { result } = renderWithProps(mockUser);
    await waitFor(() => expect(result.current.currentUser).toEqual(mockUser));

    let switched = true;
    await act(async () => { switched = await result.current.switchProfile("page-1", { before }); });

    expect(switched).toBe(false);
    expect(mockUpdateSession).not.toHaveBeenCalledWith({ activePageId: "page-1" });
    expect(result.current.error).toBe("You cannot act as this page");
  });

  test("a confirmed switch, then a lost role → the nav drops back to personal (the pending switch can't revive)", async () => {
    mockSession(null);
    global.fetch = vi.fn().mockReturnValueOnce(fetchOk(mockPage));

    const { result, setProps } = renderWithProps(mockUser);
    await waitFor(() => expect(result.current.currentUser).toEqual(mockUser));
    await act(async () => { await result.current.switchProfile("page-1"); });

    // The layout confirms the switch.
    mockSession("page-1");
    act(() => setProps({ initialActivePage: mockPage }));
    expect(result.current.activePageId).toBe("page-1");

    // The role is gone: the layout stops sending the page while the session still names it.
    act(() => setProps({ initialActivePage: null }));
    await waitFor(() => expect(result.current.activePageId).toBeNull());
    expect(result.current.activeEntity).toEqual(mockUser);
  });

  // -- fetchPages -----------------------------------------------------------

  test("fetchPages → filters to ADMIN/EDITOR, excludes MEMBER", async () => {
    mockSession(null);
    const pagesData = [
      { id: "p-1", name: "Alpha", handle: "alpha", role: "ADMIN",  avatarImageId: null, avatarImage: null },
      { id: "p-2", name: "Beta",  handle: "beta",  role: "EDITOR", avatarImageId: null, avatarImage: null },
      { id: "p-3", name: "Gamma", handle: "gamma", role: "MEMBER", avatarImageId: null, avatarImage: null },
    ];
    global.fetch = vi.fn().mockReturnValueOnce(fetchOk(pagesData));  // /api/me/pages

    const { result } = renderWithProps(mockUser);
    await waitFor(() => expect(result.current.currentUser).toEqual(mockUser));

    await act(async () => { await result.current.fetchPages(); });

    expect(result.current.pages).toHaveLength(2);
    expect(result.current.pages.map((p) => p.id)).toEqual(["p-1", "p-2"]);
    expect(result.current.pages.every((p) => ["ADMIN", "EDITOR"].includes(p.role))).toBe(true);
  });

  // -- Guard ----------------------------------------------------------------

  test("useActiveProfile throws when used outside ActiveProfileProvider", () => {
    expect(() => renderHook(() => useActiveProfile())).toThrow(
      "useActiveProfile must be used within an ActiveProfileProvider"
    );
  });
});
