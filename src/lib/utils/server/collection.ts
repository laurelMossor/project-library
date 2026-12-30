// ⚠️ SERVER-ONLY: one page of a collection (Explore, a person's profile, a page), for every view.
import type { Prisma } from "@prisma/client";
import { headers } from "next/headers";
import { unstable_rethrow } from "next/navigation";
import { prisma } from "./prisma";
import { isRateLimited } from "./rate-limit";
import { collectionOf, type CollectionPlace, type ViewerContext } from "./visibility";
import { contentSearchClauses, matchingTags } from "./search";
import { canPinContent, otherPinnedCount, withCanPin } from "./pin";
import { eventCollectionFields, postCollectionFields, type EventCollectionRow, type PostCollectionRow } from "./fields";
import { toCollectionPosts } from "./post";
import { toCollectionEvents } from "./event";
import { pinScopeColumns, type PinScope } from "@/lib/const/pin";
import type { CollectionItem, CollectionPageData } from "@/lib/types/collection";
import type { FilterParamState } from "@/lib/utils/collection-filters";
import { endedWhere, notEndedWhere } from "@/lib/utils/event-time";
import {
	COLLECTION_PAGE_SIZE,
	type CollectionPosition,
	type CollectionSection,
	type PageCursor,
	type PageLink,
} from "@/lib/utils/paging";

type Table = "post" | "event";
type Direction = "asc" | "desc";

/**
 * A section's order: a time column, then on a tie posts before events (or after), then the id.
 * Only Postgres compares ids, and only within one table: JS string order can differ from its.
 */
type SectionOrder = { field: "createdAt" | "eventDateTime" | "pinnedAt"; direction: Direction; postsFirst: boolean };
/** One table's rows in a section. */
type Part = { table: Table; where: object };
type Section = { key: CollectionSection; order: SectionOrder; parts: Part[] };
/** A row read with its card fields, and its time in the column it was ordered by. */
type Row = { at: Date } & ({ table: "post"; raw: PostCollectionRow } | { table: "event"; raw: EventCollectionRow });
/** A row and the section it came from: enough to bookmark it. */
type PlacedRow = Row & { section: CollectionSection };
/** Where a read starts: just past this row. */
type Mark = { at: Date; table: Table; id: string };
/** One page, before its rows become cards. */
type Paged = { pins: Row[]; rows: PlacedRow[]; page: number; cursor: PageCursor | null; previous: PageLink | null; next: PageLink | null };

/** A profile's pinned items, latest pin first. */
const PIN_ORDER: SectionOrder = { field: "pinnedAt", direction: "desc", postsFirst: true };

function reversed(order: SectionOrder): SectionOrder {
	return { ...order, direction: order.direction === "asc" ? "desc" : "asc", postsFirst: !order.postsFirst };
}

/**
 * The rows of `table` that come after `mark` in `order`: the one "past this card" rule, read forward
 * or, with the order reversed, back. In the mark's own table a tie on time goes to the id; in the
 * other table a tie is past the mark when that table's rows follow the mark's on a tie.
 */
function beyond(order: SectionOrder, mark: Mark, table: Table): object {
	const [past, pastOrTie] = order.direction === "desc" ? (["lt", "lte"] as const) : (["gt", "gte"] as const);
	const { field } = order;
	if (table === mark.table) {
		return { AND: [{ [field]: { [pastOrTie]: mark.at } }, { OR: [{ [field]: { [past]: mark.at } }, { id: { [past]: mark.id } }] }] };
	}
	const tiesFollow = order.postsFirst ? table === "event" : table === "post";
	return { [field]: { [tiesFollow ? pastOrTie : past]: mark.at } };
}

/** A row's time in the column its section orders by. The parts' filters make sure every row read has one. */
function timeOf(raw: { createdAt: Date; pinnedAt: Date | null; eventDateTime?: Date }, field: SectionOrder["field"]): Date {
	return (field === "eventDateTime" ? raw.eventDateTime : raw[field]) ?? raw.createdAt;
}

/**
 * Up to `take` rows of one section past `from` (from its start when null), in `order`, with their
 * card fields. The parts read in parallel, each from its index, and merge on time, then table.
 */
async function readSection(order: SectionOrder, parts: Part[], from: Mark | null, take?: number): Promise<Row[]> {
	const orderBy = [{ [order.field]: order.direction }, { id: order.direction }];
	const lists = await Promise.all(parts.map(async (part): Promise<Row[]> => {
		const where = from ? { AND: [part.where, beyond(order, from, part.table)] } : part.where;
		if (part.table === "post") {
			const rows = await prisma.post.findMany({
				where: where as Prisma.PostWhereInput,
				orderBy: orderBy as Prisma.PostOrderByWithRelationInput[],
				take,
				select: postCollectionFields,
			});
			return rows.map((raw) => ({ table: "post" as const, at: timeOf(raw, order.field), raw }));
		}
		const rows = await prisma.event.findMany({
			where: where as Prisma.EventWhereInput,
			orderBy: orderBy as Prisma.EventOrderByWithRelationInput[],
			take,
			select: eventCollectionFields,
		});
		return rows.map((raw) => ({ table: "event" as const, at: timeOf(raw, order.field), raw }));
	}));
	const sign = order.direction === "asc" ? 1 : -1;
	const rank = (row: Row) => ((row.table === "post") === order.postsFirst ? 0 : 1);
	// A stable sort, so within a part Postgres's order (by id) stands.
	return lists.flat().sort((a, b) => sign * (a.at.getTime() - b.at.getTime()) || rank(a) - rank(b)).slice(0, take);
}

/**
 * Up to `take` rows past `from` across the sections in order, or back toward the first for
 * "before". Starts in the section `from` names, just past it (with no `from`, at the start of the
 * first), then reads whole sections until it has enough.
 */
async function walk(
	sections: Section[],
	from: CollectionPosition | null,
	direction: PageCursor["direction"],
	take: number,
): Promise<PlacedRow[]> {
	const start = from ? sections.findIndex((s) => s.key === from.section) : 0;
	const step = direction === "after" ? 1 : -1;
	const rows: PlacedRow[] = [];
	for (let i = start; i >= 0 && i < sections.length && rows.length < take; i += step) {
		const { key, order, parts } = sections[i];
		const read = await readSection(direction === "after" ? order : reversed(order), parts, i === start ? from : null, take - rows.length);
		rows.push(...read.map((row) => ({ ...row, section: key })));
	}
	return rows;
}

const positionOf = (row: PlacedRow): CollectionPosition => ({ section: row.section, at: row.at, table: row.table, id: row.raw.id });

/** The rows' cards, with their images, in the rows' order. */
async function toItems(rows: Row[]): Promise<CollectionItem[]> {
	const [posts, events] = await Promise.all([
		toCollectionPosts(rows.flatMap((row) => (row.table === "post" ? [row.raw] : []))),
		toCollectionEvents(rows.flatMap((row) => (row.table === "event" ? [row.raw] : []))),
	]);
	const cards = new Map<string, CollectionItem>([
		...posts.map((p): [string, CollectionItem] => [`post:${p.id}`, p]),
		...events.map((e): [string, CollectionItem] => [`event:${e.id}`, e]),
	]);
	// `toCollectionPosts` leaves out a post with no author.
	return rows.flatMap((row) => cards.get(`${row.table}:${row.raw.id}`) ?? []);
}

/**
 * A tab's order, as sections paged in sequence.
 * - All and Posts: by when items were made, newest or oldest first; posts before events on a tie.
 * - Events: upcoming soonest first, an event under way counting as upcoming, then ended, most
 *   recent first. Upcoming reads in two parts, under way and starting later, so neither reads
 *   past every ended event to find its first row.
 * `cursor` is where this read starts, not `query.cursor`: page 1 builds its sections with none.
 */
function sectionsFor(
	query: FilterParamState,
	cursor: PageCursor | null,
	now: Date,
	listed: (table: Table, ...extra: object[]) => object,
): Section[] {
	if (query.collectionType !== "event") {
		const tables: Table[] = query.collectionType === "all" ? ["post", "event"] : ["post"];
		return [{
			key: "created",
			order: { field: "createdAt", direction: query.sort === "oldest" ? "asc" : "desc", postsFirst: true },
			parts: tables.map((table) => ({ table, where: listed(table) })),
		}];
	}
	const started = { eventDateTime: { lt: now } };
	// A page that starts after an event still to come is past every event under way.
	const pastUnderWay = cursor?.direction === "after" && cursor.position.section === "upcoming" && cursor.position.at >= now;
	return [
		{
			key: "upcoming",
			order: { field: "eventDateTime", direction: "asc", postsFirst: true },
			parts: [
				...(pastUnderWay ? [] : [{ table: "event" as const, where: listed("event", started, notEndedWhere(now)) }]),
				{ table: "event", where: listed("event", { eventDateTime: { gte: now } }) },
			],
		},
		{
			key: "ended",
			order: { field: "eventDateTime", direction: "desc", postsFirst: true },
			parts: [{ table: "event", where: listed("event", started, endedWhere(now)) }],
		},
	];
}

/**
 * One page of a collection: what belongs to `place` and this viewer may see there
 * (`collectionOf`), narrowed by the query's search and topics, in its tab's order (`sectionsFor`).
 *
 * Pages go by bookmark. A page reads the 12 cards just past its bookmark (`after`), or just before
 * it (`before`), straight off an index, so a deep page costs what page 1 does, and nothing is
 * counted. Page 1 has no bookmark; on a profile it leads with that profile's own pins. A bookmark
 * that leads nowhere (past the end, back past the start, or from another tab) shows page 1.
 *
 * Search matches the title, the description, or a topic; topics match when one of an item's
 * topics contains one of them, ignoring case.
 */
export async function getCollectionPage(
	place: CollectionPlace,
	viewer: ViewerContext,
	query: FilterParamState,
): Promise<CollectionPageData> {
	const now = new Date();
	const search = query.search.trim();
	const [searchTags, topicTags] = await Promise.all([
		search ? matchingTags([search]) : [],
		query.tags.length > 0 ? matchingTags(query.tags) : [],
	]);
	const filters = {
		AND: [
			...contentSearchClauses(search, searchTags),
			...(query.tags.length > 0 ? [{ tags: { hasSome: topicTags } }] : []),
		],
	};
	const where = (table: Table, ...extra: object[]) => collectionOf(place, viewer, { AND: [filters, ...extra] }, table);

	const scope: PinScope | null = place.type === "PAGE" ? { pageId: place.id } : place.type === "USER" ? { userId: place.id } : null;
	// Only a profile's own pins lead it. A page's pin on a member's post keeps its date order on the
	// member's profile.
	const pinnedHere = scope && { ...pinScopeColumns(scope), pinnedAt: { not: null } };
	const listed = (table: Table, ...extra: object[]) => where(table, ...(pinnedHere ? [{ NOT: pinnedHere }] : []), ...extra);
	const sectionsFrom = (cursor: PageCursor | null) => sectionsFor(query, cursor, now, listed);
	const tables: Table[] = query.collectionType === "all" ? ["post", "event"] : [query.collectionType];
	const size = COLLECTION_PAGE_SIZE;
	const link = (page: number, direction: PageCursor["direction"], row: PlacedRow): PageLink =>
		({ page, cursor: { direction, position: positionOf(row) } });

	const firstPage = async (): Promise<Paged> => {
		const [pins, rows] = await Promise.all([
			pinnedHere ? readSection(PIN_ORDER, tables.map((table) => ({ table, where: where(table, pinnedHere) })), null) : [],
			walk(sectionsFrom(null), null, "after", size + 1),
		]);
		// Pins are capped at 3. At least one row stays, so Next has a bookmark.
		const shown = rows.slice(0, Math.max(1, size - pins.length));
		return {
			pins,
			rows: shown,
			page: 1,
			cursor: null,
			previous: null,
			next: rows.length > shown.length ? link(2, "after", shown[shown.length - 1]) : null,
		};
	};

	const pageAt = async (cursor: PageCursor): Promise<Paged> => {
		const read = await walk(sectionsFrom(cursor), cursor.position, cursor.direction, size + 1);
		const more = read.length > size;
		// Nothing past the bookmark, or the start reached going back: page 1.
		if (cursor.direction === "after" ? read.length === 0 : !more) return firstPage();
		const rows = cursor.direction === "after" ? read.slice(0, size) : read.slice(0, size).reverse();
		const page = Math.max(2, query.page);
		return {
			pins: [],
			rows,
			page,
			cursor,
			previous: page === 2 ? { page: 1, cursor: null } : link(page - 1, "before", rows[0]),
			next: cursor.direction === "before" || more ? link(page + 1, "after", rows[rows.length - 1]) : null,
		};
	};

	const asked = query.cursor;
	const cursor = asked && sectionsFrom(null).some((s) => s.key === asked.position.section) ? asked : null;
	const [paged, located, canPin, pinnedCount] = await Promise.all([
		cursor ? pageAt(cursor) : firstPage(),
		prisma.event.findFirst({
			where: collectionOf(place, viewer, { latitude: { not: null }, longitude: { not: null } }, "event") as Prisma.EventWhereInput,
			select: { id: true },
		}),
		scope ? canPinContent(viewer.userId, { userId: null, ...pinScopeColumns(scope) }) : false,
		// No one signed out can pin, so their count is never read.
		scope && viewer.userId ? otherPinnedCount(scope, {}) : null,
	]);
	const items = await toItems([...paged.pins, ...paged.rows]);

	return {
		query: { ...query, search, page: paged.page, cursor: paged.cursor },
		items: scope ? await withCanPin(items, viewer.userId, scope) : items,
		previous: paged.previous,
		next: paged.next,
		hasLocationData: located !== null,
		pinnedCount: canPin ? pinnedCount : null,
	};
}

/**
 * Searches share one limit across every collection: a search or topic filter is the costly read. A
 * plain page reads a dozen rows off an index, whatever its depth, so it isn't counted.
 */
const COLLECTION_SEARCH_RATE_LIMIT = { maxRequests: 60, windowMs: 60_000 };
export const SEARCH_BUSY_MESSAGE = "Too many searches. Please try again in a minute.";
export const LOAD_FAILED_MESSAGE = "Couldn't load this right now. Please try again.";

/** A collection that couldn't be read: the query as asked, nothing in it, and why. */
function unavailable(query: FilterParamState, unavailableMessage: string): { data: CollectionPageData; unavailableMessage: string } {
	return {
		data: { query, items: [], previous: null, next: null, hasLocationData: false, pinnedCount: null },
		unavailableMessage,
	};
}

/**
 * A page of a collection for its server page: Explore, Events, a profile or a page. Over the search
 * limit no query runs; a read that fails comes back as a message where the results would be, so the
 * rest of the page still renders. Next's own redirects and not-found pass through.
 */
export async function loadCollectionPage(
	place: CollectionPlace,
	viewer: ViewerContext,
	query: FilterParamState,
): Promise<{ data: CollectionPageData; unavailableMessage?: string }> {
	const searching = query.search.trim() !== "" || query.tags.length > 0;
	if (searching && (await isRateLimited(await headers(), "collection-search", COLLECTION_SEARCH_RATE_LIMIT))) {
		return unavailable(query, SEARCH_BUSY_MESSAGE);
	}
	try {
		return { data: await getCollectionPage(place, viewer, query) };
	} catch (error) {
		unstable_rethrow(error);
		console.error("[collection] page failed", error);
		return unavailable(query, LOAD_FAILED_MESSAGE);
	}
}
