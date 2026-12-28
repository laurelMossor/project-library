import type { ReactNode } from "react";
import { FilterBoard } from "../filter-sort/FilterBoard";
import { FilteredCollection } from "./FilteredCollection";
import { PaginationControls } from "./PaginationControls";
import { EmptyState } from "./EmptyState";
import { CollectionItem, AboutCollectionItem, FilterCollectionType } from "@/lib/types/collection";
import { SortType, ViewType } from "@/lib/hooks/useFilter";
import { usePagination } from "@/lib/hooks/usePagination";
import { SearchBar } from "../search/SearchBar";
import { HeadingTitle } from "../text/HeadingTitle";
import { PinConfig } from "./CollectionCard";

type CollectionPageProps = {
	filteredItems: CollectionItem[];
	prependItems?: AboutCollectionItem[];
	loading: boolean;
	error: string;
	search: string;
	onSearchChange: (value: string) => void;
	collectionTypeFilter: FilterCollectionType;
	onCollectionTypeChange: (collectionType: FilterCollectionType) => void;
	sort: SortType;
	onSortChange: (sort: SortType) => void;
	view: ViewType;
	onViewChange: (view: ViewType) => void;
	hasLocationData: boolean;
	selectedTags: string[];
	onTagsChange: (tags: string[]) => void;
	availableTags: string[];
	/** Heading over the collection. Omit it for no heading (profile pages already name the owner above). */
	title?: string;
	/** Sits where the heading would, left of the search bar. */
	headerAction?: ReactNode;
	searchPlaceholder?: string;
	/** The collection holds one type only, so the type filter and sort are hidden. */
	fixedType?: "event";
	itemsPerPage?: number;
	showCreateLinks?: boolean;
	pinConfig?: PinConfig;
	emptyMessage?: string;
};

export function CollectionPage({
	filteredItems,
	prependItems = [],
	loading,
	error,
	search,
	onSearchChange,
	collectionTypeFilter,
	onCollectionTypeChange,
	sort,
	onSortChange,
	view,
	onViewChange,
	hasLocationData,
	selectedTags,
	onTagsChange,
	availableTags,
	title,
	headerAction,
	searchPlaceholder,
	fixedType,
	itemsPerPage = 12,
	showCreateLinks = true,
	pinConfig,
	emptyMessage,
}: CollectionPageProps) {
	// Use pagination hook to slice items for current page
	const {
		paginatedItems,
		currentPage,
		totalPages,
		nextPage,
		previousPage,
	} = usePagination(filteredItems, itemsPerPage);

	return (
		<div className="max-w-6xl mx-auto w-full">
			<div className="flex items-center justify-between gap-4 mb-4">
				{title && <HeadingTitle title={title} />}
				{headerAction}
				<div className="flex-1 max-w-lg ml-auto">
					<SearchBar searchValue={search} onSearchChange={onSearchChange} placeholder={searchPlaceholder} />
				</div>
			</div>

			<FilterBoard
				fixedType={fixedType}
				collectionTypeFilter={collectionTypeFilter}
				onCollectionTypeChange={onCollectionTypeChange}
				sort={sort}
				onSortChange={onSortChange}
				view={view}
				onViewChange={onViewChange}
				hasLocationData={hasLocationData}
				selectedTags={selectedTags}
				onTagsChange={onTagsChange}
				availableTags={availableTags}
			/>
			{/* Loading state — only shown on initial load, not during re-fetches */}
			{loading && filteredItems.length === 0 && (
				<div className="text-center py-12">
					<p>Loading collections...</p>
				</div>
			)}

			{/* Error state */}
			{error && (
				<div className="text-center py-12">
					<p className="text-red-500">{error}</p>
				</div>
			)}

			{/* Empty state — only after we've finished loading */}
			{!loading && !error && filteredItems.length === 0 && prependItems.length === 0 && (
				<EmptyState
					collectionTypeFilter={collectionTypeFilter}
					search={search}
					showCreateLinks={showCreateLinks}
					message={emptyMessage}
				/>
			)}

			{/* Content display — show even during re-fetch to avoid flash */}
			{!error && (filteredItems.length > 0 || prependItems.length > 0) && (
				<>
					<div className={loading ? "opacity-60 transition-opacity" : "transition-opacity"}>
						<FilteredCollection items={paginatedItems} prependItems={prependItems} view={view} pinConfig={pinConfig} />
					</div>
					<PaginationControls
						currentPage={currentPage}
						totalPages={totalPages}
						onPrevious={previousPage}
						onNext={nextPage}
					/>
				</>
			)}
		</div>
	);
}