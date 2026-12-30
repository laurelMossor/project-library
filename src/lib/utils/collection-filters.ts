// A collection's query: what the URL carries (type, sort, view, topics, search, page and its
// bookmark), read on the server page and written by `useFilterParams`. Pure, so both sides share one module.
import { FILTER_COLLECTION_TYPES, type FilterCollectionType } from "@/lib/types/collection";
import { decodePosition, encodePosition, type PageCursor } from "@/lib/utils/paging";
import { MAX_TAG_LENGTH } from "@/lib/validations";

/** The sort menu, in order. The URL (`?sort=`) accepts these values only. */
export const SORT_OPTIONS = [
	{ value: "newest", label: "Newest First" },
	{ value: "oldest", label: "Oldest First" },
	// { value: "relevance", label: "Relevance" }, // back when search ranks results
] as const;
export type SortType = (typeof SORT_OPTIONS)[number]["value"];

export const VIEW_TYPES = ["grid", "list", "map"] as const;
export type ViewType = (typeof VIEW_TYPES)[number];

/** The filter state a collection shows. */
export interface FilterState {
	collectionType: FilterCollectionType;
	sort: SortType;
	view: ViewType;
	tags: string[];
}

/** A collection before anyone filters it. The URL leaves these values out. */
export const DEFAULT_FILTER_STATE: FilterState = { collectionType: "all", sort: "newest", view: "grid", tags: [] };

/**
 * What the filter controls read and write (`useFilterParams`). `fixedType` pins the collection to
 * one type, so the type filter and sort are hidden.
 */
export type FilterStore = {
	state: FilterState;
	set: (next: Partial<FilterState>) => void;
	fixedType?: "event";
};

/**
 * A collection's whole query: its filters, the search, the page number (from 1) and the bookmark
 * the page starts at. With no bookmark the page is page 1, whatever the number says.
 */
export type FilterParamState = FilterState & { search: string; page: number; cursor: PageCursor | null };

/**
 * Longest search kept, and most topics kept; each topic is also cut to `MAX_TAG_LENGTH`. Paging
 * limits the rows sent back, not the work to find them.
 */
export const MAX_SEARCH_LENGTH = 200;
export const MAX_FILTER_TOPICS = 20;

const VALID_TYPES: readonly string[] = Object.values(FILTER_COLLECTION_TYPES);
const VALID_SORTS: readonly string[] = SORT_OPTIONS.map((o) => o.value);
const VALID_VIEWS: readonly string[] = VIEW_TYPES;

/** The keys `filterParamsUrl` owns. Every other param in the URL (`edit`) is left as it is. */
const FILTER_KEYS = ["type", "sort", "view", "tags", "search", "page", "after", "before"] as const;

type RawParams = Record<string, string | string[] | undefined>;

const first = (value: string | string[] | undefined): string | undefined =>
	Array.isArray(value) ? value[0] : value;

/**
 * The query a URL names, defaults filled in. Invalid values fall back to the default; the search
 * and topics are capped. The bookmark is `after`, else `before`; a bad one is none (page 1).
 * `fixedType` forces the type (Events shows events only).
 */
export function parseFilterParams(params: RawParams, fixedType?: "event"): FilterParamState {
	const type = first(params.type);
	const sort = first(params.sort);
	const view = first(params.view);
	const tags = first(params.tags);
	const page = Number(first(params.page));
	const after = first(params.after);
	const before = first(params.before);
	const position = after !== undefined ? decodePosition(after) : before !== undefined ? decodePosition(before) : null;
	return {
		collectionType: fixedType ?? (type && VALID_TYPES.includes(type) ? (type as FilterCollectionType) : DEFAULT_FILTER_STATE.collectionType),
		sort: sort && VALID_SORTS.includes(sort) ? (sort as SortType) : DEFAULT_FILTER_STATE.sort,
		view: view && VALID_VIEWS.includes(view) ? (view as ViewType) : DEFAULT_FILTER_STATE.view,
		tags: tags ? tags.split(",").map((t) => t.trim().slice(0, MAX_TAG_LENGTH)).filter(Boolean).slice(0, MAX_FILTER_TOPICS) : [],
		search: (first(params.search) ?? "").trim().slice(0, MAX_SEARCH_LENGTH),
		page: Number.isInteger(page) && page >= 1 ? page : 1,
		cursor: position ? { direction: after !== undefined ? "after" : "before", position } : null,
	};
}

/**
 * The URL for `state` on `pathname`. Starts from the current params, so the ones it doesn't own
 * (`edit=true` on your own profile) survive; drops the one-time `notice`. Writes only what differs
 * from the defaults, `page` only past 1, the bookmark as `after` or `before`, and never `type` when
 * the collection's type is fixed.
 */
export function filterParamsUrl(pathname: string, current: URLSearchParams, state: FilterParamState, fixedType?: "event"): string {
	const params = new URLSearchParams(current);
	for (const key of FILTER_KEYS) params.delete(key);
	params.delete("notice");
	if (!fixedType && state.collectionType !== DEFAULT_FILTER_STATE.collectionType) params.set("type", state.collectionType);
	if (state.sort !== DEFAULT_FILTER_STATE.sort) params.set("sort", state.sort);
	if (state.view !== DEFAULT_FILTER_STATE.view) params.set("view", state.view);
	if (state.tags.length > 0) params.set("tags", state.tags.join(","));
	if (state.search) params.set("search", state.search);
	if (state.page > 1) params.set("page", String(state.page));
	if (state.cursor) params.set(state.cursor.direction, encodePosition(state.cursor.position));
	const qs = params.toString();
	return qs ? `${pathname}?${qs}` : pathname;
}
