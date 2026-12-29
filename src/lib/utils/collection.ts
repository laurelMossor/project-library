import { CollectionItem, isEvent, isPost, getCollectionItemType, getCollectionItemDate, getCollectionItemCreatedAt, isPastEvent } from "../types/collection";
import type { EventItem } from "../types/event";

import { FilterCollectionType } from "../types/collection";

/** Events with lat/lng set (includes past). */
export function getEventsWithCoords(
	items: CollectionItem[]
): (EventItem & { latitude: number; longitude: number })[] {
	return items
		.filter(isEvent)
		.filter((e): e is EventItem & { latitude: number; longitude: number } =>
			e.latitude !== null && e.longitude !== null
		);
}

/** Upcoming events with coords — the set Map View should plot. */
export function getMappableEvents(
	items: CollectionItem[]
): (EventItem & { latitude: number; longitude: number })[] {
	return getEventsWithCoords(items).filter((e) => !isPastEvent(e) && !e.cancelledAt);
}

export const itemHasCollectionType = (item: CollectionItem) => isEvent(item) || isPost(item);


/**
 * Generate a stable React key for a collection item
 */
export function getCollectionItemKey(item: CollectionItem): string {
	return `${getCollectionItemType(item)}-${item.id}`;
}

/**
 * Sort collection items by date.
 * - "all" / "post" tabs: sort by createdAt so events intermix with posts by post date.
 * - "event" tab: upcoming events first (soonest → furthest), then past events (most recent → oldest).
 */
export function sortCollectionItemsByDate<T extends CollectionItem>(
	items: T[],
	direction: "newest" | "oldest",
	filterType: FilterCollectionType = "all"
): T[] {
	if (filterType === "event") {
		return sortEventsForExploration(items);
	}

	const sorted = [...items];
	const multiplier = direction === "newest" ? -1 : 1;

	sorted.sort((a, b) => {
		const dateA = getCollectionItemCreatedAt(a);
		const dateB = getCollectionItemCreatedAt(b);
		return (dateA.getTime() - dateB.getTime()) * multiplier;
	});

	return sorted;
}

function sortEventsForExploration<T extends CollectionItem>(items: T[]): T[] {
	const upcoming: T[] = [];
	const past: T[] = [];

	for (const item of items) {
		if (isPastEvent(item)) {
			past.push(item);
		} else {
			upcoming.push(item);
		}
	}

	upcoming.sort((a, b) =>
		getCollectionItemDate(a).getTime() - getCollectionItemDate(b).getTime()
	);
	past.sort((a, b) =>
		getCollectionItemDate(b).getTime() - getCollectionItemDate(a).getTime()
	);

	return [...upcoming, ...past];
}
