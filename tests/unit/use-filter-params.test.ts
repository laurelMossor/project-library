/**
 * The URL owns a collection's filters. A filter change rewrites the URL in place, without asking
 * the server to render the page again (which would re-read the session and swap whose lists show).
 */
import { describe, test, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

const replace = vi.fn();
let params = new URLSearchParams();
vi.mock("next/navigation", () => ({
  useSearchParams: () => params,
  usePathname: () => "/events",
  useRouter: () => ({ replace }),
}));

import { getBackToCollection, useFilterParams } from "@/lib/hooks/useFilterParams";

beforeEach(() => {
  vi.clearAllMocks();
  params = new URLSearchParams();
  sessionStorage.clear();
});

describe("useFilterParams", () => {
  test("reads the filters from the URL, with defaults", () => {
    params = new URLSearchParams("view=list&tags=art,tech&search=zine");
    const { result } = renderHook(() => useFilterParams());
    expect(result.current.filters).toEqual({ collectionType: "all", sort: "newest", view: "list", tags: ["art", "tech"], search: "zine" });
  });

  test("a bare URL is the defaults, so a link to the page resets it", () => {
    const { result } = renderHook(() => useFilterParams());
    expect(result.current.filters.view).toBe("grid");
  });

  test("a change rewrites the URL in place, keeps the rest, and never navigates", () => {
    params = new URLSearchParams("search=zine");
    const replaceState = vi.spyOn(window.history, "replaceState");
    const { result } = renderHook(() => useFilterParams());
    act(() => result.current.setFilters({ view: "list" }));
    expect(replaceState).toHaveBeenCalledWith(null, "", "/events?view=list&search=zine");
    expect(replace).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("filterUrl:/events")).toBe("/events?view=list&search=zine");
    expect(sessionStorage.getItem("lastCollection")).toBe("/events");
  });

  test("back to the defaults is the bare path", () => {
    params = new URLSearchParams("view=list");
    const replaceState = vi.spyOn(window.history, "replaceState");
    const { result } = renderHook(() => useFilterParams());
    act(() => result.current.setFilters({ view: "grid" }));
    expect(replaceState).toHaveBeenCalledWith(null, "", "/events");
  });

  test("values the URL can't hold fall back to the defaults", () => {
    params = new URLSearchParams("type=widget&sort=loudest&view=globe");
    const { result } = renderHook(() => useFilterParams());
    expect(result.current.filters).toMatchObject({ collectionType: "all", sort: "newest", view: "grid" });
  });
});

describe("getBackToCollection", () => {
  test("a direct visit goes back to the fallback", () => {
    expect(getBackToCollection("/explore")).toEqual({ href: "/explore", label: "Back to Explore" });
  });

  test("goes back to the collection this tab last showed, with its filters", () => {
    sessionStorage.setItem("lastCollection", "/events");
    sessionStorage.setItem("filterUrl:/events", "/events?view=list");
    expect(getBackToCollection("/explore")).toEqual({ href: "/events?view=list", label: "Back to Events" });
  });
});
