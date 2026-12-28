import { describe, test, expect, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { DEFAULT_FILTER_STATE, useFilter, useLocalFilterState, type FilterState } from "@/lib/hooks/useFilter";
import type { EventItem } from "@/lib/types/event";
import type { PostCollectionItem } from "@/lib/types/post";
import type { CollectionItem } from "@/lib/types/collection";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const USER = {
  id: "u1",
  handle: "alice",
  displayName: "Alice",
  firstName: "Alice",
  lastName: null,
  avatarImageId: null,
};

function makeEvent(overrides: Partial<EventItem> = {}): EventItem {
  return {
    id: "ev1",
    userId: "u1",
    pageId: null,
    asPageId: null,
    showOnAuthorProfile: false,
    type: "event",
    title: "Test Event",
    content: "Event content",
    tags: [],
    topics: [],
    user: USER,
    page: null,
    pinnedAt: null,
    createdAt: new Date("2024-06-01"),
    updatedAt: new Date("2024-06-01"),
    eventDateTime: new Date("2024-07-01"),
    eventEndDateTime: null,
    eventTimezone: null,
    location: "Portland, OR",
    latitude: null,
    longitude: null,
    status: "PUBLISHED",
    contentVisibility: "LISTED",
    images: [],
    ...overrides,
  };
}

function makePost(overrides: Partial<PostCollectionItem> = {}): PostCollectionItem {
  return {
    id: "p1",
    userId: "u1",
    pageId: null,
    asPageId: null,
    showOnAuthorProfile: false,
    type: "post",
    title: "Test Post",
    content: "Post content",
    tags: [],
    topics: [],
    user: USER,
    page: null,
    createdAt: new Date("2024-05-01"),
    updatedAt: new Date("2024-05-01"),
    eventId: null,
    parentPostId: null,
    pinnedAt: null,
    status: "PUBLISHED" as const,
    contentVisibility: "LISTED",
    images: [],
    ...overrides,
  };
}

// "All" tab sorts everything by createdAt.
// ev1 createdAt Jun → newest; p1 createdAt May; ev2 createdAt Apr; p2 createdAt Mar → oldest
const ITEMS: CollectionItem[] = [
  makeEvent({ id: "ev1", tags: ["tech", "community"], eventDateTime: new Date("2024-07-01"), createdAt: new Date("2024-06-01") }),
  makeEvent({ id: "ev2", tags: ["art"], eventDateTime: new Date("2024-04-01"), createdAt: new Date("2024-04-01") }),
  makePost({ id: "p1", tags: ["tech"], createdAt: new Date("2024-05-01") }),
  makePost({ id: "p2", tags: [], createdAt: new Date("2024-03-01") }),
];

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

/** useFilter over a profile's own state, as ProfileCollectionSection uses it. */
function renderLocal(items: CollectionItem[] = ITEMS) {
  return renderHook(() => {
    const store = useLocalFilterState();
    return { store, items: useFilter(items, store) };
  });
}
const withState = (over: Partial<FilterState>) => ({ state: { ...DEFAULT_FILTER_STATE, ...over }, set: vi.fn() });

describe("useFilter", () => {
  test("returns all items when no filters set", () => {
    const { result } = renderLocal();
    expect(result.current.items).toHaveLength(4);
  });

  test("filters to event type only", () => {
    const { result } = renderLocal();
    act(() => result.current.store.set({ collectionType: "event" }));
    expect(result.current.items.every((i) => i.type === "event")).toBe(true);
    expect(result.current.items).toHaveLength(2);
  });

  test("filters to post type only", () => {
    const { result } = renderLocal();
    act(() => result.current.store.set({ collectionType: "post" }));
    expect(result.current.items.every((i) => i.type === "post")).toBe(true);
    expect(result.current.items).toHaveLength(2);
  });

  test("tag filter includes only items with matching tag", () => {
    const { result } = renderLocal();
    act(() => result.current.store.set({ tags: ["tech"] }));
    const ids = result.current.items.map((i) => i.id);
    expect(ids).toContain("ev1");
    expect(ids).toContain("p1");
    expect(ids).not.toContain("ev2");
    expect(ids).not.toContain("p2");
  });

  // "All" tab sorts by createdAt for all items.
  // Newest order: ev1(Jun), p1(May), ev2(Apr), p2(Mar)
  test("sort newest orders by display date descending", () => {
    const { result } = renderLocal();
    expect(result.current.items.map((i) => i.id)).toEqual(["ev1", "p1", "ev2", "p2"]);
  });

  test("sort oldest orders by display date ascending", () => {
    const { result } = renderLocal();
    act(() => result.current.store.set({ sort: "oldest" }));
    expect(result.current.items.map((i) => i.id)).toEqual(["p2", "ev2", "p1", "ev1"]);
  });

  test("type + tag filters compose, and one change keeps the others", () => {
    const { result } = renderLocal();
    act(() => result.current.store.set({ collectionType: "event" }));
    act(() => result.current.store.set({ tags: ["tech"] }));
    expect(result.current.items.map((i) => i.id)).toEqual(["ev1"]);
    expect(result.current.store.state).toMatchObject({ collectionType: "event", tags: ["tech"], view: "grid" });
  });
});

// Explore and Events: the URL owns the filters, so the hook keeps no copy of its own.
describe("useFilter over a store it doesn't own", () => {
  test("shows the state it's given", () => {
    const { result } = renderHook(() => useFilter(ITEMS, withState({ collectionType: "post" })));
    expect(result.current.every((i) => i.type === "post")).toBe(true);
  });

  test("relevance keeps the order the search returned", () => {
    const { result } = renderHook(() => useFilter(ITEMS, withState({ sort: "relevance" })));
    expect(result.current.map((i) => i.id)).toEqual(ITEMS.map((i) => i.id));
  });
});
