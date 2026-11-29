"use client";

/**
 * A short-lived note that this tab just ran an action or switched profiles on `path`.
 * Not found reads it: a sync that lands on Not found goes to Explore, while a typed visit
 * to the same URL still shows Not found. sessionStorage survives the reload Not found uses
 * to leave a hidden page.
 */
const KEY = "prolib:profile-sync";
const TTL_MS = 30_000;

export function markProfileSync(path = window.location.pathname): void {
	try {
		sessionStorage.setItem(KEY, JSON.stringify({ path, at: Date.now() }));
	} catch {
		// A blocked store just leaves a hidden page as Not found.
	}
}

/** True when this path was marked within the last 30 seconds. Always clears the mark. */
export function takeProfileSync(path: string): boolean {
	try {
		const raw = sessionStorage.getItem(KEY);
		sessionStorage.removeItem(KEY);
		if (!raw) return false;
		const marked = JSON.parse(raw) as { path?: unknown; at?: unknown };
		return marked.path === path && typeof marked.at === "number" && Date.now() - marked.at < TTL_MS;
	} catch {
		return false;
	}
}
