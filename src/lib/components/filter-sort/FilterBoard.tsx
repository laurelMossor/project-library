import { SORT_OPTIONS, type FilterStore, type SortType } from "@/lib/utils/collection-filters";
import { CollectionTypeFilters } from "./CollectionTypeFilters";
import { ViewToggle } from "./ViewToggle";
import { TagInputField } from "@/lib/components/inline-editable/TagInputField";

type FilterBoardProps = {
	/** A fixed type hides the type filter and the sort: events always list upcoming first. */
	filter: FilterStore & { hasLocationData: boolean };
};

export function FilterBoard({ filter }: FilterBoardProps) {
	const { state, set, fixedType, hasLocationData } = filter;

	return (
		<div className="mb-8">
			{/* Title and collection type filters */}
			{!fixedType && (
				<div className="flex items-center justify-end mb-4">
					<CollectionTypeFilters
						collectionTypeFilter={state.collectionType}
						onCollectionTypeChange={(collectionType) => set({ collectionType })}
					/>
				</div>
			)}

			{/* Sort and view toggle */}
			<div className="flex flex-wrap items-center gap-4 mb-4">
				{!fixedType && (
					<select
						value={state.sort}
						onChange={(e) => set({ sort: e.target.value as SortType })}
						className="border border-rich-brown bg-warm-grey p-2 text-grey-white rounded text-sm font-semibold"
					>
						{SORT_OPTIONS.map((o) => (
							<option key={o.value} value={o.value}>{o.label}</option>
						))}
					</select>
				)}

				<ViewToggle view={state.view} onViewChange={(view) => set({ view })} hasLocationData={hasLocationData} />
			</div>

			{/* Tag filter */}
			<div className="mb-4">
				<p className="text-xs font-semibold uppercase tracking-wider text-misty-forest mb-2">
					Explore by topic
				</p>
				<TagInputField tags={state.tags} onTagsChange={(tags) => set({ tags })} />
			</div>
		</div>
	);
}
