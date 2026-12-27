import { useMemo, useState } from "react";
import { CollectionItem, FilterCollectionType } from "@/lib/types/collection";
import { filterCollectionItems, sortCollectionItemsByDate, filterCollectionItemsByTags } from "@/lib/utils/collection";

export type SortType = "newest" | "oldest" | "relevance";
export type ViewType = "grid" | "list" | "map";

export interface FilterInitialValues {
	collectionType?: FilterCollectionType;
	sort?: SortType;
	view?: ViewType;
	tags?: string[];
}

/** The filter state a collection shows. */
export interface FilterState {
	collectionType: FilterCollectionType;
	sort: SortType;
	view: ViewType;
	tags: string[];
}

/**
 * Filter, sort, and view state for a list of items. By default it holds its own state, seeded from
 * `initialValues`. Pass `controlled` when something else owns the state (the URL, on Explore and
 * Events), so there's no second copy to drift from it.
 */
export function useFilter(
	items: CollectionItem[],
	initialValues?: FilterInitialValues,
	controlled?: { state: FilterState; set: (next: Partial<FilterState>) => void },
) {
	const [ownType, setOwnType] = useState<FilterCollectionType>(initialValues?.collectionType ?? "all");
	const [ownSort, setOwnSort] = useState<SortType>(initialValues?.sort ?? "newest");
	const [ownView, setOwnView] = useState<ViewType>(initialValues?.view ?? "grid");
	const [ownTags, setOwnTags] = useState<string[]>(initialValues?.tags ?? []);

	const collectionTypeFilter = controlled ? controlled.state.collectionType : ownType;
	const sort = controlled ? controlled.state.sort : ownSort;
	const view = controlled ? controlled.state.view : ownView;
	const selectedTags = controlled ? controlled.state.tags : ownTags;
	const setCollectionTypeFilter = (next: FilterCollectionType) => controlled ? controlled.set({ collectionType: next }) : setOwnType(next);
	const setSort = (next: SortType) => controlled ? controlled.set({ sort: next }) : setOwnSort(next);
	const setView = (next: ViewType) => controlled ? controlled.set({ view: next }) : setOwnView(next);
	const setSelectedTags = (next: string[]) => controlled ? controlled.set({ tags: next }) : setOwnTags(next);

	const filteredItems = useMemo(() => {
		let filtered = filterCollectionItems(items, collectionTypeFilter);
		
		// Filter by tags if any are selected
		if (selectedTags.length > 0) {
			filtered = filterCollectionItemsByTags(filtered, selectedTags);
		}
		
		// Sort items (relevance is handled by API search, so no sorting needed)
		if (sort === "newest" || sort === "oldest") {
			return sortCollectionItemsByDate(filtered, sort, collectionTypeFilter);
		}
		
		return filtered;
	}, [items, collectionTypeFilter, sort, selectedTags]);

	// Extract all unique tags from items
	const availableTags = useMemo(() => {
		const tagSet = new Set<string>();
		items.forEach((item) => {
			item.tags?.forEach((tag) => tagSet.add(tag));
		});
		return Array.from(tagSet).sort();
	}, [items]);

	return {
		filteredItems,
		collectionTypeFilter,
		setCollectionTypeFilter,
		sort,
		setSort,
		view,
		setView,
		selectedTags,
		setSelectedTags,
		availableTags,
	};
}

