"use client";

import { useState, useEffect, useMemo, useRef, type ReactNode } from "react";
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
	// The URL owns the filters and the committed search (useFilterParams). There is no second copy.
	const { filters, setFilters } = useFilterParams();

	const [events, setEvents] = useState<EventItem[]>([]);
	const [posts, setPosts] = useState<PostCollectionItem[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");
	// What's typed. It reaches the URL (and the fetch) after a pause, so a half-typed term never does.
	const [searchText, setSearchText] = useState(filters.search);

	// All items for filtering
	const allItems: CollectionItem[] = useMemo(() => [...events, ...posts], [events, posts]);

	// A fixed type is part of the page, so it stays out of the URL.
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
	} = useFilter(allItems, undefined, {
		state: { ...filters, collectionType: type ?? filters.collectionType },
		set: ({ collectionType, ...rest }) => setFilters(type || collectionType === undefined ? rest : { ...rest, collectionType }),
	});

	// Check if any events have location data for map view
	const hasLocationData = useMemo(
		() => events.some((e) => e.latitude !== null && e.longitude !== null),
		[events]
	);

	// A link that changes the search (the Events menu item clears it) resets the box too. Our own
	// commit doesn't, so a keystroke made while it lands isn't lost.
	const committedSearch = useRef(filters.search);
	useEffect(() => {
		if (filters.search === committedSearch.current) return;
		committedSearch.current = filters.search;
		setSearchText(filters.search);
	}, [filters.search]);

	// Commit the typed search to the URL after a pause.
	useEffect(() => {
		if (searchText === filters.search) return;
		const timeoutId = setTimeout(() => {
			committedSearch.current = searchText;
			setFilters({ search: searchText });
		}, 300);
		return () => clearTimeout(timeoutId);
	}, [searchText, filters.search, setFilters]);

	// One fetch on load, then one per committed search. A slower, older answer never wins.
	useEffect(() => {
		let current = true;
		const search = filters.search || undefined;
		setLoading(true);
		setError("");
		Promise.all([fetchEvents(search), type ? [] : fetchPosts(search)])
			.then(([eventsData, postsData]) => {
				if (!current) return;
				setEvents(eventsData);
				setPosts(postsData);
			})
			.catch(() => { if (current) setError("Failed to load collections"); })
			.finally(() => { if (current) setLoading(false); });
		return () => { current = false; };
	}, [filters.search, type]);

	return (
		<CollectionPage
			title={title}
			headerAction={headerAction}
			searchPlaceholder={searchPlaceholder}
			fixedType={type}
			filteredItems={filteredItems}
			loading={loading}
			error={error}
			search={searchText}
			onSearchChange={setSearchText}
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
