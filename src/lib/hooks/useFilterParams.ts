import { useCallback, useMemo } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { FILTER_COLLECTION_TYPES, FilterCollectionType } from "@/lib/types/collection";
import { SortType, ViewType, FilterInitialValues } from "./useFilter";
import { EVENTS } from "@/lib/const/routes";

const LAST_COLLECTION_KEY = "lastCollection";

// Valid values for URL params
const VALID_TYPES = Object.values(FILTER_COLLECTION_TYPES) as FilterCollectionType[];
const VALID_SORTS: SortType[] = ["newest", "oldest", "relevance"];
const VALID_VIEWS: ViewType[] = ["grid", "list", "map"];

function parseFilterParams(searchParams: URLSearchParams): FilterInitialValues {
	const typeParam = searchParams.get("type");
	const sortParam = searchParams.get("sort");
	const viewParam = searchParams.get("view");
	const tagsParam = searchParams.get("tags");

	return {
		collectionType: VALID_TYPES.includes(typeParam as FilterCollectionType)
			? (typeParam as FilterCollectionType)
			: undefined,
		sort: VALID_SORTS.includes(sortParam as SortType)
			? (sortParam as SortType)
			: undefined,
		view: VALID_VIEWS.includes(viewParam as ViewType)
			? (viewParam as ViewType)
			: undefined,
		tags: tagsParam ? tagsParam.split(",").filter(Boolean) : undefined,
	};
}

export interface FilterParamState {
	collectionType: FilterCollectionType;
	sort: SortType;
	view: ViewType;
	tags: string[];
	search: string;
}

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
		const parsed = parseFilterParams(searchParams);
		return {
			collectionType: parsed.collectionType ?? "all",
			sort: parsed.sort ?? "newest",
			view: parsed.view ?? "grid",
			tags: parsed.tags ?? [],
			search: searchParams.get("search") ?? "",
		};
	}, [searchParams]);

	const setFilters = useCallback((next: Partial<FilterParamState>) => {
		const state = { ...filters, ...next };
		const params = new URLSearchParams();
		if (state.collectionType !== "all") params.set("type", state.collectionType);
		if (state.sort !== "newest") params.set("sort", state.sort);
		if (state.view !== "grid") params.set("view", state.view);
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

export function getPersistedFilterUrl(pathname: string, fallback: string): string {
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
