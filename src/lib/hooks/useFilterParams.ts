import { useCallback, useMemo } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { FILTER_COLLECTION_TYPES, FilterCollectionType } from "@/lib/types/collection";
import { DEFAULT_FILTER_STATE, SORT_OPTIONS, VIEW_TYPES, type FilterState, type SortType, type ViewType } from "./useFilter";
import { EVENTS } from "@/lib/const/routes";

const LAST_COLLECTION_KEY = "lastCollection";

const VALID_TYPES = Object.values(FILTER_COLLECTION_TYPES) as FilterCollectionType[];
const VALID_SORTS: readonly string[] = SORT_OPTIONS.map((o) => o.value);
const VALID_VIEWS: readonly string[] = VIEW_TYPES;

/** The filters a URL names: each valid value it carries, and nothing for the ones it doesn't. */
function parseFilterParams(searchParams: URLSearchParams): Partial<FilterState> {
	const parsed: Partial<FilterState> = {};
	const type = searchParams.get("type");
	const sort = searchParams.get("sort");
	const view = searchParams.get("view");
	const tags = searchParams.get("tags");
	if (type && VALID_TYPES.includes(type as FilterCollectionType)) parsed.collectionType = type as FilterCollectionType;
	if (sort && VALID_SORTS.includes(sort)) parsed.sort = sort as SortType;
	if (view && VALID_VIEWS.includes(view)) parsed.view = view as ViewType;
	if (tags) parsed.tags = tags.split(",").filter(Boolean);
	return parsed;
}

export type FilterParamState = FilterState & { search: string };

/**
 * A collection's filters, owned by the URL. `filters` is read from the URL every render, so a link
 * to the same page (the Events menu item) resets them. `setFilters` writes the URL with
 * `history.replaceState`: Next keeps `useSearchParams` in step without asking the server to render
 * the page again, and the server page (with whoever the session is now) stays as it was.
 */
export function useFilterParams() {
	const searchParams = useSearchParams();
	const pathname = usePathname();

	const filters = useMemo((): FilterParamState => {
		return { ...DEFAULT_FILTER_STATE, ...parseFilterParams(searchParams), search: searchParams.get("search") ?? "" };
	}, [searchParams]);

	const setFilters = useCallback((next: Partial<FilterParamState>) => {
		const state = { ...filters, ...next };
		const params = new URLSearchParams();
		if (state.collectionType !== DEFAULT_FILTER_STATE.collectionType) params.set("type", state.collectionType);
		if (state.sort !== DEFAULT_FILTER_STATE.sort) params.set("sort", state.sort);
		if (state.view !== DEFAULT_FILTER_STATE.view) params.set("view", state.view);
		if (state.tags.length > 0) params.set("tags", state.tags.join(","));
		if (state.search) params.set("search", state.search);

		const qs = params.toString();
		const url = qs ? `${pathname}?${qs}` : pathname;
		window.history.replaceState(null, "", url);
		try {
			sessionStorage.setItem(`filterUrl:${pathname}`, url);
			sessionStorage.setItem(LAST_COLLECTION_KEY, pathname);
		} catch {}
	}, [filters, pathname]);

	return { filters, setFilters };
}

function getPersistedFilterUrl(pathname: string, fallback: string): string {
	if (typeof window === "undefined") return fallback;
	try { return sessionStorage.getItem(`filterUrl:${pathname}`) ?? fallback; } catch { return fallback; }
}

/**
 * The "Back to …" link to whichever of Explore or Events this tab last showed, with its filters.
 * `fallback` is the collection for a direct visit.
 */
export function getBackToCollection(fallback: string): { href: string; label: string } {
	let path = fallback;
	try { path = sessionStorage.getItem(LAST_COLLECTION_KEY) ?? fallback; } catch {}
	return {
		href: getPersistedFilterUrl(path, path),
		label: path === EVENTS ? "Back to Events" : "Back to Explore",
	};
}
