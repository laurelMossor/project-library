import type { ReactNode } from "react";
import { FilterBoard } from "../filter-sort/FilterBoard";
import { FilteredCollection } from "./FilteredCollection";
import { PaginationControls } from "./PaginationControls";
import { EmptyState } from "./EmptyState";
import { CollectionItem, AboutCollectionItem } from "@/lib/types/collection";
import type { FilterStore } from "@/lib/utils/collection-filters";
import { SearchBar } from "../search/SearchBar";
import { HeadingTitle } from "../text/HeadingTitle";
import { PinConfig } from "./CollectionCard";

type CollectionPageProps = {
	/** This page's items, as the server paged them. */
	items: CollectionItem[];
	prependItems?: AboutCollectionItem[];
	/** A change is on its way from the server; the current page stays up, dimmed. */
	loading: boolean;
	search: string;
	onSearchChange: (value: string) => void;
	/** The filters, plus whether the Map view has anything to show. */
	filter: FilterStore & { hasLocationData: boolean };
	currentPage: number;
	totalPages: number;
	pageHref: (page: number) => string;
	/** Heading over the collection. Omit it for no heading (profile pages already name the owner above). */
	title?: string;
	/** Sits where the heading would, left of the search bar. */
	headerAction?: ReactNode;
	searchPlaceholder?: string;
	showCreateLinks?: boolean;
	pinConfig?: PinConfig;
	emptyMessage?: string;
	/** Replaces the results, for a collection that couldn't be read (rate limited). */
	unavailableMessage?: string;
};

export function CollectionPage({
	items,
	prependItems = [],
	loading,
	search,
	onSearchChange,
	filter,
	currentPage,
	totalPages,
	pageHref,
	title,
	headerAction,
	searchPlaceholder,
	showCreateLinks = true,
	pinConfig,
	emptyMessage,
	unavailableMessage,
}: CollectionPageProps) {
	const empty = items.length === 0 && prependItems.length === 0;
	return (
		<div className="max-w-6xl mx-auto w-full">
			<div className="flex items-center justify-between gap-4 mb-4">
				{title && <HeadingTitle title={title} />}
				{headerAction}
				<div className="flex-1 max-w-lg ml-auto">
					<SearchBar searchValue={search} onSearchChange={onSearchChange} placeholder={searchPlaceholder} />
				</div>
			</div>

			<FilterBoard filter={filter} />

			{unavailableMessage ? (
				<div className="text-center py-12">
					<p className="text-red-500">{unavailableMessage}</p>
				</div>
			) : empty ? (
				<EmptyState
					collectionTypeFilter={filter.state.collectionType}
					search={search}
					showCreateLinks={showCreateLinks}
					message={emptyMessage}
				/>
			) : (
				<>
					<div className={loading ? "opacity-60 transition-opacity" : "transition-opacity"}>
						<FilteredCollection items={items} prependItems={prependItems} view={filter.state.view} pinConfig={pinConfig} />
					</div>
					<PaginationControls
						currentPage={currentPage}
						totalPages={totalPages}
						previousHref={currentPage > 1 ? pageHref(currentPage - 1) : null}
						nextHref={currentPage < totalPages ? pageHref(currentPage + 1) : null}
					/>
				</>
			)}
		</div>
	);
}
