import { describe, test, expect } from "vitest";
import {
  DEFAULT_FILTER_STATE,
  filterParamsUrl,
  MAX_FILTER_TOPICS,
  MAX_SEARCH_LENGTH,
  parseFilterParams,
  SORT_OPTIONS,
} from "@/lib/utils/collection-filters";

describe("parseFilterParams", () => {
  test("a bare URL is the defaults, page 1, no search", () => {
    expect(parseFilterParams({})).toEqual({ ...DEFAULT_FILTER_STATE, search: "", page: 1 });
  });

  test("reads each filter", () => {
    expect(parseFilterParams({ type: "event", sort: "oldest", view: "map", tags: "wood, art,", search: " zine ", page: "3" }))
      .toEqual({ collectionType: "event", sort: "oldest", view: "map", tags: ["wood", "art"], search: "zine", page: 3 });
  });

  test("values the URL can't hold fall back to the defaults", () => {
    expect(parseFilterParams({ type: "widget", sort: "relevance", view: "globe", page: "-2" }))
      .toMatchObject({ collectionType: "all", sort: "newest", view: "grid", page: 1 });
    expect(parseFilterParams({ page: "1.5" }).page).toBe(1);
    expect(parseFilterParams({ page: "abc" }).page).toBe(1);
  });

  test("a repeated key is read as its first value", () => {
    expect(parseFilterParams({ sort: ["oldest", "newest"] }).sort).toBe("oldest");
  });

  test("caps the search and the topics", () => {
    expect(parseFilterParams({ search: "x".repeat(500) }).search).toHaveLength(MAX_SEARCH_LENGTH);
    const many = Array.from({ length: 30 }, (_, i) => `t${i}`).join(",");
    expect(parseFilterParams({ tags: many }).tags).toHaveLength(MAX_FILTER_TOPICS);
  });

  test("a fixed type wins over the URL", () => {
    expect(parseFilterParams({ type: "post" }, "event").collectionType).toBe("event");
  });

  test("relevance is not offered: it never ranked", () => {
    expect(SORT_OPTIONS.map((o) => o.value)).toEqual(["newest", "oldest"]);
  });
});

describe("filterParamsUrl", () => {
  const state = (raw: Record<string, string> = {}) => parseFilterParams(raw);

  test("the defaults are the bare path", () => {
    expect(filterParamsUrl("/explore", new URLSearchParams("view=list&page=2"), state())).toBe("/explore");
  });

  test("keeps params it doesn't own, like edit mode, and drops the one-time notice", () => {
    expect(filterParamsUrl("/alice", new URLSearchParams("edit=true&notice=hidden"), state({ view: "list" })))
      .toBe("/alice?edit=true&view=list");
  });

  test("page only past 1", () => {
    expect(filterParamsUrl("/explore", new URLSearchParams(), state({ page: "2" }))).toBe("/explore?page=2");
    expect(filterParamsUrl("/explore", new URLSearchParams(), state({ page: "1" }))).toBe("/explore");
  });

  test("never writes the type when it is fixed", () => {
    expect(filterParamsUrl("/events", new URLSearchParams(), parseFilterParams({}, "event"), "event")).toBe("/events");
  });

  test("round-trips through parseFilterParams", () => {
    const query = state({ type: "post", sort: "oldest", view: "list", tags: "wood,art", search: "zine", page: "4" });
    const url = new URL(filterParamsUrl("/explore", new URLSearchParams(), query), "http://x");
    expect(parseFilterParams(Object.fromEntries(url.searchParams))).toEqual(query);
  });
});
