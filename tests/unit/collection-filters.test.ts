import { describe, test, expect } from "vitest";
import {
  DEFAULT_FILTER_STATE,
  filterParamsUrl,
  MAX_FILTER_TOPICS,
  MAX_SEARCH_LENGTH,
  parseFilterParams,
  SORT_OPTIONS,
} from "@/lib/utils/collection-filters";
import { encodePosition, type CollectionPosition } from "@/lib/utils/paging";
import { MAX_TAG_LENGTH } from "@/lib/validations";

const position: CollectionPosition = { section: "created", at: new Date("2026-12-01T10:00:00.250Z"), table: "event", id: "e1" };
const token = encodePosition(position);

describe("parseFilterParams", () => {
  test("a bare URL is the defaults, page 1, no search, no bookmark", () => {
    expect(parseFilterParams({})).toEqual({ ...DEFAULT_FILTER_STATE, search: "", page: 1, cursor: null });
  });

  test("reads each filter", () => {
    expect(parseFilterParams({ type: "event", sort: "oldest", view: "map", tags: "wood, art,", search: " zine ", page: "3" }))
      .toEqual({ collectionType: "event", sort: "oldest", view: "map", tags: ["wood", "art"], search: "zine", page: 3, cursor: null });
  });

  test("reads the bookmark from after, or else before", () => {
    expect(parseFilterParams({ page: "3", after: token }).cursor).toEqual({ direction: "after", position });
    expect(parseFilterParams({ page: "3", before: token }).cursor).toEqual({ direction: "before", position });
    expect(parseFilterParams({ after: token, before: encodePosition({ ...position, id: "e2" }) }).cursor)
      .toEqual({ direction: "after", position });
  });

  test("a bookmark it can't read is none", () => {
    expect(parseFilterParams({ page: "3", after: "c.soon.p.e1" }).cursor).toBeNull();
    expect(parseFilterParams({ page: "3", after: "c.soon.p.e1", before: token }).cursor).toBeNull();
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

  test("caps the search, the number of topics, and each topic's length", () => {
    expect(parseFilterParams({ search: "x".repeat(500) }).search).toHaveLength(MAX_SEARCH_LENGTH);
    const many = Array.from({ length: 30 }, (_, i) => `t${i}`).join(",");
    expect(parseFilterParams({ tags: many }).tags).toHaveLength(MAX_FILTER_TOPICS);
    expect(parseFilterParams({ tags: `${"w".repeat(60)},art` }).tags).toEqual(["w".repeat(MAX_TAG_LENGTH), "art"]);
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

  test("writes the bookmark under its direction, and drops one it no longer holds", () => {
    expect(filterParamsUrl("/explore", new URLSearchParams(), state({ page: "2", after: token })))
      .toBe(`/explore?page=2&after=${token}`);
    expect(filterParamsUrl("/explore", new URLSearchParams(`page=3&before=${token}`), state({ view: "list" })))
      .toBe("/explore?view=list");
  });

  test("round-trips through parseFilterParams", () => {
    for (const direction of ["after", "before"]) {
      const query = state({ type: "post", sort: "oldest", view: "list", tags: "wood,art", search: "zine", page: "4", [direction]: token });
      const url = new URL(filterParamsUrl("/explore", new URLSearchParams(), query), "http://x");
      expect(parseFilterParams(Object.fromEntries(url.searchParams))).toEqual(query);
    }
  });
});
