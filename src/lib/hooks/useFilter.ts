import { useMemo, useState } from "react";
import { CollectionItem, FilterCollectionType } from "@/lib/types/collection";
import { filterCollectionItems, sortCollectionItemsByDate, filterCollectionItemsByTags } from "@/lib/utils/collection";

/** The sort menu, in order. The URL (`?sort=`) accepts these values only. */
export const SORT_OPTIONS = [
	{ value: "newest", label: "Newest First" },
	{ value: "oldest", label: "Oldest First" },
	{ value: "relevance", label: "Relevance" },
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
 * Who owns a collection's filters: the URL on Explore and Events (`useFilterParams`), the component
 * on a profile (`useLocalFilterState`). `fixedType` pins the collection to one type, so the type
 * filter and sort are hidden.
 */
export type FilterStore = {
	state: FilterState;
	set: (next: Partial<FilterState>) => void;
	fixedType?: "event";
};

/** Filters held by the component, starting from the defaults. */
export function useLocalFilterState(): FilterStore {
	const [state, setState] = useState(DEFAULT_FILTER_STATE);
	return { state, set: (next) => setState((prev) => ({ ...prev, ...next })) };
}

/** The items the store's filters let through, in its sort order. */
export function useFilter(items: CollectionItem[], { state }: FilterStore): CollectionItem[] {
	const { collectionType, sort, tags } = state;
	return useMemo(() => {
		let filtered = filterCollectionItems(items, collectionType);
		if (tags.length > 0) filtered = filterCollectionItemsByTags(filtered, tags);
		// Relevance is the search API's order, so it isn't re-sorted here.
		if (sort === "newest" || sort === "oldest") return sortCollectionItemsByDate(filtered, sort, collectionType);
		return filtered;
	}, [items, collectionType, sort, tags]);
}
