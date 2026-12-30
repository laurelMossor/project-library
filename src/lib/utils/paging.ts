/** How many cards a collection shows a page. */
export const COLLECTION_PAGE_SIZE = 12;

/**
 * A run of a collection's order. All and Posts are one run by when items were made ("created");
 * the Events tab is "upcoming", then "ended".
 */
export type CollectionSection = "created" | "upcoming" | "ended";

/** One card's place in its collection's order: its section, its time there, and which row it is. */
export type CollectionPosition = { section: CollectionSection; at: Date; table: "post" | "event"; id: string };

/** The cards just after, or just before, a position. */
export type PageCursor = { direction: "after" | "before"; position: CollectionPosition };

/** Where Previous or Next goes: the page number it shows, and its cursor (null is page 1). */
export type PageLink = { page: number; cursor: PageCursor | null };

const SECTION_CODES: Record<CollectionSection, string> = { created: "c", upcoming: "u", ended: "e" };
const TABLE_CODES = { post: "p", event: "e" } as const;
const POSITION = /^([cue])\.(\d{1,16})\.([pe])\.([A-Za-z0-9_-]{1,64})$/;
/** The latest time a Date can hold. */
const MAX_TIME = 8.64e15;

/** A position as it sits in the URL: "c.1767000000000.p.<id>". */
export function encodePosition({ section, at, table, id }: CollectionPosition): string {
	return `${SECTION_CODES[section]}.${at.getTime()}.${TABLE_CODES[table]}.${id}`;
}

/** The position a URL token names, or null for anything else. */
export function decodePosition(token: string): CollectionPosition | null {
	const match = POSITION.exec(token);
	if (!match) return null;
	const [, section, time, table, id] = match;
	const ms = Number(time);
	if (ms > MAX_TIME) return null;
	return {
		section: section === "c" ? "created" : section === "u" ? "upcoming" : "ended",
		at: new Date(ms),
		table: table === "p" ? "post" : "event",
		id,
	};
}
