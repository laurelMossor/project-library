import { useCallback, useEffect, useOptimistic, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { filterParamsUrl, type FilterParamState, type FilterState, type FilterStore } from "@/lib/utils/collection-filters";
import type { PageLink } from "@/lib/utils/paging";
import { EVENTS } from "@/lib/const/routes";

const LAST_COLLECTION_KEY = "lastCollection";

type Options = { remember?: boolean; fixedType?: "event" };

/**
 * A collection's query, owned by the URL. The server page reads the URL and renders the page of
 * rows; `query` is what it rendered from (`data.query`, as served). A change writes the URL
 * with `router.replace`, so the server renders the collection again, as whoever the session is now,
 * beside the rest of the page (the Events rail comes from the same render).
 *
 * The controls follow an optimistic copy of `query`, so they show a change at once and a second
 * change made before the first lands builds on it. A filter, search or sort change goes back to
 * page 1 and drops the bookmark; a view switch keeps both, since the rows are the same. Page links
 * carry the page number and bookmark the server handed back (`data.previous`, `data.next`).
 * `remember` saves the URL, bookmark and all, for "Back to Explore"; profiles pass false so it
 * never points at one.
 */
export function useFilterParams(query: FilterParamState, { remember = true, fixedType }: Options = {}) {
	const router = useRouter();
	const pathname = usePathname();
	const searchParams = useSearchParams();
	const [current, setOptimistic] = useOptimistic(query);
	const [pending, startTransition] = useTransition();

	const write = useCallback((next: FilterParamState) => {
		startTransition(() => {
			setOptimistic(next);
			router.replace(filterParamsUrl(pathname, searchParams, next, fixedType), { scroll: false });
		});
	}, [router, pathname, searchParams, fixedType, setOptimistic]);

	const set = useCallback((next: Partial<FilterState>) => {
		const onlyView = Object.keys(next).every((key) => key === "view");
		write({ ...current, ...next, page: onlyView ? current.page : 1, cursor: onlyView ? current.cursor : null });
	}, [current, write]);

	const setSearch = useCallback((search: string) => {
		write({ ...current, search, page: 1, cursor: null });
	}, [current, write]);

	const pageHref = useCallback(
		(link: PageLink) => filterParamsUrl(pathname, searchParams, { ...query, page: link.page, cursor: link.cursor }, fixedType),
		[pathname, searchParams, query, fixedType],
	);

	const url = filterParamsUrl(pathname, searchParams, query, fixedType);
	useEffect(() => {
		if (!remember) return;
		try {
			sessionStorage.setItem(`filterUrl:${pathname}`, url);
			sessionStorage.setItem(LAST_COLLECTION_KEY, pathname);
		} catch {}
	}, [remember, pathname, url]);

	const store: FilterStore = { state: current, set, fixedType };
	return { store, search: current.search, setSearch, pageHref, pending };
}

function getPersistedFilterUrl(pathname: string, fallback: string): string {
	if (typeof window === "undefined") return fallback;
	try { return sessionStorage.getItem(`filterUrl:${pathname}`) ?? fallback; } catch { return fallback; }
}

/**
 * The "Back to …" link to whichever of Explore or Events this tab last showed, with its filters
 * and page. `fallback` is the collection for a direct visit.
 */
export function getBackToCollection(fallback: string): { href: string; label: string } {
	let path = fallback;
	try { path = sessionStorage.getItem(LAST_COLLECTION_KEY) ?? fallback; } catch {}
	return {
		href: getPersistedFilterUrl(path, path),
		label: path === EVENTS ? "Back to Events" : "Back to Explore",
	};
}
