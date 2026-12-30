import { CollectionItem, isEvent, isPost, getCollectionItemType, getCollectionItemDate, isPastEvent } from "../types/collection";
import type { EventItem } from "../types/event";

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
 * Events in the Events order, for a short list already in hand (My events' Hosting tab): upcoming
 * soonest first, an event under way counting as upcoming, then ended, most recent first. The
 * Events tab of a collection reads the same order from the database (`sectionsFor` in
 * `utils/server/collection.ts`).
 */
export function sortUpcomingFirst<T extends CollectionItem>(items: T[]): T[] {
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
