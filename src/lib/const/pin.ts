/** One profile holds at most this many pinned posts and events, together. */
export const MAX_PINNED_PER_PROFILE = 3;

export const PIN_CAP_MESSAGE = `You can only pin up to ${MAX_PINNED_PER_PROFILE} items.`;

/** Whose pin slot an item spends. A page item belongs to that page; a personal item belongs to its author. */
export type PinScope = { pageId: string } | { userId: string };

/**
 * The columns every item in this profile's pin slots has: the page's own, or the person's on no
 * page. The one statement of the split; the pin count, the pin button and a profile's pinned
 * section all read it.
 */
export function pinScopeColumns(scope: PinScope): { pageId: string } | { userId: string; pageId: null } {
	return "pageId" in scope ? { pageId: scope.pageId } : { userId: scope.userId, pageId: null };
}

/** True when this item spends the given profile's pin slot. */
export function inPinScope(item: { userId: string | null; pageId: string | null }, scope: PinScope): boolean {
	const columns = pinScopeColumns(scope);
	return (item.pageId ?? null) === columns.pageId && (!("userId" in columns) || item.userId === columns.userId);
}
