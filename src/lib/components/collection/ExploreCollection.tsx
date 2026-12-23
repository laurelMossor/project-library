"use client";

import { useState, useEffect, useRef, useMemo, type ReactNode } from "react";
import { CollectionItem } from "@/lib/types/collection";
import { fetchEvents } from "@/lib/utils/event-client";
import { fetchPosts } from "@/lib/utils/post-client";
import { EventItem } from "@/lib/types/event";
import { PostCollectionItem } from "@/lib/types/post";
import { useFilter } from "@/lib/hooks/useFilter";
import { useFilterParams } from "@/lib/hooks/useFilterParams";
import { CollectionPage } from "@/lib/components/collection/CollectionPage";

type ExploreCollectionProps = {
	/** CollectionPage heading (h1). */
	title?: string;
	/** Sits where the heading would. */
	headerAction?: ReactNode;
	/** Fixes the collection to one type: no type filter, no sort, and `?type=` is ignored. */
	type?: "event";
	searchPlaceholder?: string;
};

/** The public collection with search, topics and views, kept in step with the URL. */
export function ExploreCollection({ title, headerAction, type, searchPlaceholder }: ExploreCollectionProps) {
	const { initialFilters, initialSearch, updateUrl } = useFilterParams();

	const [events, setEvents] = useState<EventItem[]>([]);
	const [posts, setPosts] = useState<PostCollectionItem[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");
	const [search, setSearch] = useState(initialSearch);

	// All items for filtering
	const allItems: CollectionItem[] = useMemo(() => [...events, ...posts], [events, posts]);

	// Use filter hook for filtering, sorting, and view state
	const {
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
	} = useFilter(allItems, type ? { ...initialFilters, collectionType: type } : initialFilters);

	// A link to /explore or /explore?type=event while already on Explore changes the URL without
	// remounting, so follow the URL's type. It runs only when the URL's type changes: the filter
	// buttons write the URL after the state, so by then the two already agree.
	const urlType = initialFilters.collectionType ?? "all";
	useEffect(() => {
		if (!type) setCollectionTypeFilter(urlType);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [urlType]);

	// Check if any events have location data for map view
	const hasLocationData = useMemo(
		() => events.some((e) => e.latitude !== null && e.longitude !== null),
		[events]
	);

	// Track the last search value committed to the URL so immediate filter
	// syncs don't write a half-typed search term.
	const committedSearch = useRef(initialSearch);

	// A fixed type is part of the page, so it stays out of the URL.
	const syncUrl = (searchValue: string) =>
		updateUrl({ collectionType: type ? "all" : collectionTypeFilter, sort, view, tags: selectedTags, search: searchValue });

	// Sync filter/sort/view/tags to URL immediately when they change
	useEffect(() => {
		syncUrl(committedSearch.current);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [collectionTypeFilter, sort, view, selectedTags]);

	// Debounced search — syncs to API and URL together
	useEffect(() => {
		const timeoutId = setTimeout(() => {
			committedSearch.current = search;
			loadCollections();
			syncUrl(search);
		}, 300);

		return () => clearTimeout(timeoutId);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [search]);

	// Initial load
	useEffect(() => {
		loadCollections();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	const loadCollections = async () => {
		setLoading(true);
		setError("");

		try {
			const [eventsData, postsData] = await Promise.all([
				fetchEvents(search || undefined),
				type ? [] : fetchPosts(search || undefined),
			]);
			setEvents(eventsData);
			setPosts(postsData);
		} catch {
			setError("Failed to load collections");
		} finally {
			setLoading(false);
		}
	};

	return (
		<CollectionPage
			title={title}
			headerAction={headerAction}
			searchPlaceholder={searchPlaceholder}
			fixedType={type}
			filteredItems={filteredItems}
			loading={loading}
			error={error}
			search={search}
			onSearchChange={setSearch}
			collectionTypeFilter={collectionTypeFilter}
			onCollectionTypeChange={setCollectionTypeFilter}
			sort={sort}
			onSortChange={setSort}
			view={view}
			onViewChange={setView}
			hasLocationData={hasLocationData}
			selectedTags={selectedTags}
			onTagsChange={setSelectedTags}
			availableTags={availableTags}
		/>
	);
}
