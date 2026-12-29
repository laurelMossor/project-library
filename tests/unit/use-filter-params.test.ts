/**
 * The URL owns a collection's query. A change writes the URL with `router.replace`, so the server
 * renders the page of rows again; the controls follow an optimistic copy until it lands.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

const replace = vi.fn();
let params = new URLSearchParams();
let pathname = "/events";
vi.mock("next/navigation", () => ({
  useSearchParams: () => params,
  usePathname: () => pathname,
  useRouter: () => ({ replace }),
}));

import { getBackToCollection, useFilterParams } from "@/lib/hooks/useFilterParams";
import { parseFilterParams } from "@/lib/utils/collection-filters";

const query = (raw: Record<string, string> = {}) => parseFilterParams(raw);

beforeEach(() => {
  vi.clearAllMocks();
  params = new URLSearchParams();
  pathname = "/events";
  sessionStorage.clear();
});

describe("useFilterParams", () => {
  test("the controls show the query the server rendered", () => {
    const { result } = renderHook(() => useFilterParams(query({ view: "list", tags: "art,tech" })));
    expect(result.current.store.state).toMatchObject({ view: "list", tags: ["art", "tech"] });
  });

  test("a filter change navigates in place, keeps other params, and goes back to page 1", () => {
    params = new URLSearchParams("edit=true&page=3");
    const { result } = renderHook(() => useFilterParams(query({ page: "3" })));
    act(() => result.current.store.set({ sort: "oldest" }));
    expect(replace).toHaveBeenCalledWith("/events?edit=true&sort=oldest", { scroll: false });
  });

  test("a view switch keeps the page", () => {
    params = new URLSearchParams("page=2");
    const { result } = renderHook(() => useFilterParams(query({ page: "2" })));
    act(() => result.current.store.set({ view: "map" }));
    expect(replace).toHaveBeenCalledWith("/events?view=map&page=2", { scroll: false });
  });

  test("a search goes back to page 1", () => {
    const { result } = renderHook(() => useFilterParams(query({ page: "4" })));
    act(() => result.current.setSearch("zine"));
    expect(replace).toHaveBeenCalledWith("/events?search=zine", { scroll: false });
  });

  test("a fixed type never reaches the URL", () => {
    const { result } = renderHook(() => useFilterParams(parseFilterParams({}, "event"), { fixedType: "event" }));
    act(() => result.current.store.set({ view: "list" }));
    expect(replace).toHaveBeenCalledWith("/events?view=list", { scroll: false });
  });

  test("page links carry the filters", () => {
    const { result } = renderHook(() => useFilterParams(query({ sort: "oldest" })));
    expect(result.current.pageHref(2)).toBe("/events?sort=oldest&page=2");
    expect(result.current.pageHref(1)).toBe("/events?sort=oldest");
  });

  test("remembers the URL for Back to Explore, unless told not to", () => {
    renderHook(() => useFilterParams(query({ view: "list", page: "2" })));
    expect(sessionStorage.getItem("filterUrl:/events")).toBe("/events?view=list&page=2");
    expect(sessionStorage.getItem("lastCollection")).toBe("/events");

    sessionStorage.clear();
    pathname = "/alice";
    renderHook(() => useFilterParams(query({ view: "list" }), { remember: false }));
    expect(sessionStorage.getItem("lastCollection")).toBeNull();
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
