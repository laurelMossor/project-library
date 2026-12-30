"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { AboutCollectionItem, CollectionPageData } from "@/lib/types/collection";
import { useDebounce } from "@/lib/hooks/useDebounce";
import { useFilterParams } from "@/lib/hooks/useFilterParams";
import { CollectionPage } from "./CollectionPage";
import { CollectionCreateButton } from "./CollectionCreateButton";
import type { NewItemTarget } from "@/lib/components/nav-bar/NewItemModal";

type CollectionProps = {
	/** One page, as the server rendered it. Everything shown comes from here. */
	data: CollectionPageData;
	/** Fixes the collection to one type: no type filter, no sort, and `?type=` is ignored. */
	fixedType?: "event";
	/** Heading (Explore). */
	title?: string;
	/** Sits where the heading would. Defaults to "+ Create" aimed at `createTarget`, when there is one. */
	headerAction?: ReactNode;
	searchPlaceholder?: string;
	/** Save the URL for "Back to Explore". Profiles pass false. */
	remember?: boolean;
	/** Cards shown before the collection on every page (a profile's About card). */
	prependCards?: AboutCollectionItem[];
	/** Set when the viewer may post to or as this profile. */
	createTarget?: NewItemTarget;
	emptyMessage?: string;
	showCreateLinks?: boolean;
	/** Shown in place of results when the collection couldn't be read. */
	unavailableMessage?: string;
};

/** A collection (Explore, Events, a profile) with search, filters, views and pages, kept in the URL. */
export function Collection({
	data,
	fixedType,
	title,
	headerAction,
	searchPlaceholder,
	remember = true,
	prependCards = [],
	createTarget,
	emptyMessage,
	showCreateLinks = true,
	unavailableMessage,
}: CollectionProps) {
	const { store, search, setSearch, pageHref, pending } = useFilterParams(data.query, { remember, fixedType });

	// What's typed. It reaches the URL (and the server) after a pause, so a half-typed term never does.
	const [searchText, setSearchText] = useState(search);

	// A link that changes the search (the Events menu item clears it) resets the box too. Our own
	// commit doesn't, so a keystroke made while it lands isn't lost.
	const committedSearch = useRef(search);
	useEffect(() => {
		if (search === committedSearch.current) return;
		committedSearch.current = search;
		setSearchText(search);
	}, [search]);

	// Commit the typed search after a pause. Only once the pause has caught up with the box: after
	// a reset, the stale debounced text would otherwise be written back.
	const debouncedSearch = useDebounce(searchText, 300);
	useEffect(() => {
		if (debouncedSearch !== searchText || debouncedSearch.trim() === search) return;
		committedSearch.current = debouncedSearch.trim();
		setSearch(debouncedSearch.trim());
	}, [debouncedSearch, searchText, search, setSearch]);

	// Page links don't scroll the window (it would jump above a profile's header or the My events
	// rail), so the collection brings its own top into view when the page changes.
	const top = useRef<HTMLDivElement>(null);
	const shownPage = useRef(data.query.page);
	useEffect(() => {
		if (shownPage.current === data.query.page) return;
		shownPage.current = data.query.page;
		top.current?.scrollIntoView({ block: "start", behavior: "smooth" });
	}, [data.query.page]);

	return (
		<div ref={top} className="scroll-mt-4">
			<CollectionPage
				title={title}
				headerAction={headerAction ?? (createTarget && <CollectionCreateButton target={createTarget} />)}
				searchPlaceholder={searchPlaceholder}
				items={data.items}
				prependItems={prependCards}
				loading={pending}
				search={searchText}
				onSearchChange={setSearchText}
				filter={{ ...store, hasLocationData: data.hasLocationData }}
				currentPage={data.query.page}
				previousHref={data.previous && pageHref(data.previous)}
				nextHref={data.next && pageHref(data.next)}
				emptyMessage={emptyMessage}
				showCreateLinks={showCreateLinks}
				pinConfig={{ pinnedCount: data.pinnedCount ?? 0 }}
				unavailableMessage={unavailableMessage}
			/>
		</div>
	);
}
