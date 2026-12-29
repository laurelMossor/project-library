/** One profile holds at most this many pinned posts and events, together. */
export const MAX_PINNED_PER_PROFILE = 3;

export const PIN_CAP_MESSAGE = `You can only pin up to ${MAX_PINNED_PER_PROFILE} items.`;

/** Whose pin slot an item spends. A page item belongs to that page; a personal item belongs to its author. */
export type PinScope = { pageId: string } | { userId: string };


/** True when this item spends the given profile's pin slot. Same split as `otherPinnedCount`. */
export function inPinScope(item: { userId: string | null; pageId: string | null }, scope: PinScope): boolean {
	if ("pageId" in scope) return item.pageId === scope.pageId;
	return item.pageId == null && item.userId === scope.userId;
}
