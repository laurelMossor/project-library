"use client";

import { useEffect, useState } from "react";
import { useDebounce } from "./useDebounce";
import { useActiveProfile } from "@/lib/contexts/ActiveProfileContext";
import { API_SEARCH_PROFILES } from "@/lib/const/routes";
import type { SearchResultItem } from "@/lib/types/search";

/** Queries shorter than this aren't sent (the API returns nothing for them either). */
export const MIN_SEARCH_LENGTH = 2;

/**
 * Debounced profile search against /api/search/profiles — the one implementation behind the profile
 * search page, the member-add dropdown, and the group member picker. A response for a superseded query
 * is ignored, so fast typing never shows stale results.
 */
export function useProfileSearch(query: string, type: "user" | "page" | "all" = "all", delay = 300) {
	const debouncedQuery = useDebounce(query.trim(), delay);
	const { activePageId } = useActiveProfile();
	const [bundle, setBundle] = useState<{ forPage: string | null; results: SearchResultItem[] }>({ forPage: null, results: [] });
	// The query the current `results` belong to. Compared during render so a just-debounced
	// query is already "loading" before the fetch effect runs — otherwise one frame paints
	// the previous empty list as "no matches."
	const [settledQuery, setSettledQuery] = useState("");

	useEffect(() => {
		if (debouncedQuery.length < MIN_SEARCH_LENGTH) {
			setBundle({ forPage: activePageId, results: [] });
			setSettledQuery(debouncedQuery);
			return;
		}
		let cancelled = false;
		const forPage = activePageId;
		fetch(API_SEARCH_PROFILES(debouncedQuery, type))
			.then((res) => (res.ok ? res.json() : { results: [] }))
			.then((data) => { if (!cancelled) setBundle({ forPage, results: data.results ?? [] }); })
			.catch(() => { if (!cancelled) setBundle({ forPage, results: [] }); })
			.finally(() => { if (!cancelled) setSettledQuery(debouncedQuery); });
		return () => { cancelled = true; };
	}, [debouncedQuery, type, activePageId]);

	const loading = debouncedQuery.length >= MIN_SEARCH_LENGTH && settledQuery !== debouncedQuery;
	// Cards stay up across a switch. Callers blank Follow until these results belong to the profile on screen.
	return { results: bundle.results, fetchedFor: bundle.forPage, loading, debouncedQuery };
}
