"use client";

import { useState, useEffect, useRef, useMemo } from "react";
import { useSearchParams } from "next/navigation";
import { CollectionItem } from "@/lib/types/collection";
import { fetchEvents } from "@/lib/utils/event-client";
import { fetchPosts } from "@/lib/utils/post-client";
import { EventItem } from "@/lib/types/event";
import { PostCollectionItem } from "@/lib/types/post";
import { useFilter } from "@/lib/hooks/useFilter";
import { useFilterParams } from "@/lib/hooks/useFilterParams";
import { CollectionPage } from "@/lib/components/collection/CollectionPage";
import { PageLayout } from "@/lib/components/layout/PageLayout";
import { WelcomeBanner } from "@/lib/components/onboarding/WelcomeBanner";
import { Notice } from "@/lib/components/ui/Notice";

export default function ExplorePage() {
	const { initialFilters, initialSearch, updateUrl } = useFilterParams();
	const notice = useSearchParams().get("notice");
	// Latch once. The filter sync rewrites the URL and drops the param; the strip still runs its timer.
	const [showHiddenNotice, setShowHiddenNotice] = useState(false);
	useEffect(() => {
		if (notice === "hidden") setShowHiddenNotice(true);
	}, [notice]);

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
	} = useFilter(allItems, initialFilters);

	// A link to /explore or /explore?type=event while already on Explore changes the URL without
	// remounting, so follow the URL's type. It runs only when the URL's type changes: the filter
	// buttons write the URL after the state, so by then the two already agree.
	const urlType = initialFilters.collectionType ?? "all";
	useEffect(() => {
		setCollectionTypeFilter(urlType);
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

	// Sync filter/sort/view/tags to URL immediately when they change
	useEffect(() => {
		updateUrl({ collectionType: collectionTypeFilter, sort, view, tags: selectedTags, search: committedSearch.current });
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [collectionTypeFilter, sort, view, selectedTags]);

	// Debounced search — syncs to API and URL together
	useEffect(() => {
		const timeoutId = setTimeout(() => {
			committedSearch.current = search;
			loadCollections();
			updateUrl({ collectionType: collectionTypeFilter, sort, view, tags: selectedTags, search });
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
				fetchPosts(search || undefined),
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
		<>
			{showHiddenNotice && (
				<Notice>That page isn&apos;t available to the profile you&apos;re browsing as.</Notice>
			)}
			<PageLayout>
			<WelcomeBanner />
			<CollectionPage
				title="Explore"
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
			</PageLayout>
		</>
	);
}
