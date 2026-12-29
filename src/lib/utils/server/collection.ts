// ⚠️ SERVER-ONLY: one page of a collection (Explore, a person's profile, a page), for every view.
import type { Prisma } from "@prisma/client";
import { headers } from "next/headers";
import { prisma } from "./prisma";
import { isRateLimited } from "./rate-limit";
import { collectionOf, type CollectionPlace, type ViewerContext } from "./visibility";
import { contentSearchClauses, matchingTags } from "./search";
import { canPinContent, otherPinnedCount, withCanPin } from "./pin";
import { postCollectionFields, eventCollectionFields } from "./fields";
import { toCollectionPosts } from "./post";
import { toCollectionEvents } from "./event";
import type { PinScope } from "@/lib/const/pin";
import type { CollectionItem, CollectionPageData } from "@/lib/types/collection";
import type { FilterParamState } from "@/lib/utils/collection-filters";
import { endedWhere, notEndedWhere } from "@/lib/utils/event-time";
import { COLLECTION_PAGE_SIZE, pageAcross, type RowRef, type Segment } from "@/lib/utils/paging";

type Table = RowRef["table"];
type Direction = "asc" | "desc";
type Order = Record<string, Direction>[];
type KeyRow = { id: string; createdAt: Date; pinnedAt: Date | null };

const keyFields = { id: true, createdAt: true, pinnedAt: true } as const;

/** Light rows (id and sort keys) from one table, in `orderBy` order. */
function readKeys(table: Table, where: object, orderBy: Order, skip?: number, take?: number): Promise<KeyRow[]> {
	return table === "post"
		? prisma.post.findMany({ where: where as Prisma.PostWhereInput, orderBy: orderBy as Prisma.PostOrderByWithRelationInput[], skip, take, select: keyFields })
		: prisma.event.findMany({ where: where as Prisma.EventWhereInput, orderBy: orderBy as Prisma.EventOrderByWithRelationInput[], skip, take, select: keyFields });
}

function countRows(table: Table, where: object): Promise<number> {
	return table === "post"
		? prisma.post.count({ where: where as Prisma.PostWhereInput })
		: prisma.event.count({ where: where as Prisma.EventWhereInput });
}

const refsOf = (table: Table, rows: { id: string }[]): RowRef[] => rows.map((r) => ({ table, id: r.id }));

/** One table in one order. */
function tableSegment(table: Table, where: object, orderBy: Order): Segment {
	return {
		count: () => countRows(table, where),
		take: async (skip, take) => refsOf(table, await readKeys(table, where, orderBy, skip, take)),
	};
}

/**
 * Posts and events merged on one key, each table already in that order. Posts come first on a tie;
 * ids are never compared here, where string order can differ from Postgres's.
 */
function mergeByKey(posts: KeyRow[], events: KeyRow[], key: (row: KeyRow) => number, direction: Direction): RowRef[] {
	const out: RowRef[] = [];
	let p = 0;
	let e = 0;
	while (p < posts.length || e < events.length) {
		const takePost = e >= events.length || (p < posts.length &&
			(direction === "desc" ? key(posts[p]) >= key(events[e]) : key(posts[p]) <= key(events[e])));
		out.push(takePost ? { table: "post", id: posts[p++].id } : { table: "event", id: events[e++].id });
	}
	return out;
}

/** Posts and events together by when they were made. Reads the first `skip + take` of each, then merges. */
function mergedSegment(postWhere: object, eventWhere: object, direction: Direction): Segment {
	const orderBy: Order = [{ createdAt: direction }, { id: direction }];
	return {
		count: async () => (await Promise.all([countRows("post", postWhere), countRows("event", eventWhere)])).reduce((a, b) => a + b, 0),
		take: async (skip, take) => {
			const [posts, events] = await Promise.all([
				readKeys("post", postWhere, orderBy, 0, skip + take),
				readKeys("event", eventWhere, orderBy, 0, skip + take),
			]);
			return mergeByKey(posts, events, (r) => r.createdAt.getTime(), direction).slice(skip, skip + take);
		},
	};
}

/** A profile's pinned rows, all of them (a few), latest pin first. Read once for both count and take. */
function pinnedSegment(tables: Table[], whereFor: (table: Table) => object): Segment {
	const orderBy: Order = [{ pinnedAt: "desc" }, { id: "desc" }];
	let rows: Promise<RowRef[]> | null = null;
	const load = () => rows ??= Promise.all(tables.map((t) => readKeys(t, whereFor(t), orderBy))).then((lists) => {
		const [first = [], second = []] = lists;
		return tables[0] === "post" && tables.length === 2
			? mergeByKey(first, second, (r) => r.pinnedAt?.getTime() ?? 0, "desc")
			: refsOf(tables[0], first);
	});
	return {
		count: async () => (await load()).length,
		take: async (skip, take) => (await load()).slice(skip, skip + take),
	};
}

/** The refs' cards, loaded once a table, in the refs' order. */
async function hydrate(refs: RowRef[], whereFor: (table: Table, ids: string[]) => object): Promise<CollectionItem[]> {
	const ids = (table: Table) => refs.filter((r) => r.table === table).map((r) => r.id);
	const [postIds, eventIds] = [ids("post"), ids("event")];
	const [posts, events] = await Promise.all([
		postIds.length
			? prisma.post.findMany({ where: whereFor("post", postIds) as Prisma.PostWhereInput, select: postCollectionFields }).then(toCollectionPosts)
			: [],
		eventIds.length
			? prisma.event.findMany({ where: whereFor("event", eventIds) as Prisma.EventWhereInput, select: eventCollectionFields }).then(toCollectionEvents)
			: [],
	]);
	const byKey = new Map<string, CollectionItem>([
		...posts.map((p): [string, CollectionItem] => [`post:${p.id}`, p]),
		...events.map((e): [string, CollectionItem] => [`event:${e.id}`, e]),
	]);
	// A row gone between the two reads just drops out.
	return refs.flatMap((r) => byKey.get(`${r.table}:${r.id}`) ?? []);
}

/**
 * One page of a collection: what belongs to `place` and this viewer may see there
 * (`collectionOf`), narrowed by the query's search and topics, in its order, a page at a time.
 *
 * Order, in segments paged in sequence:
 * - On a profile, its pinned items first, latest pin first.
 * - Posts by when they were made (newest or oldest first).
 * - Events: upcoming soonest first, then ended most recent first.
 * - All: posts and events merged by when they were made.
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
	const unpinned = scope ? [{ pinnedAt: null }] : [];
	const tables: Table[] = query.collectionType === "all" ? ["post", "event"] : [query.collectionType];
	const direction: Direction = query.sort === "oldest" ? "asc" : "desc";

	const segments: Segment[] = [
		...(scope ? [pinnedSegment(tables, (t) => where(t, { pinnedAt: { not: null } }))] : []),
		...(query.collectionType === "post"
			? [tableSegment("post", where("post", ...unpinned), [{ createdAt: direction }, { id: direction }])]
			: query.collectionType === "event"
				? [
					tableSegment("event", where("event", ...unpinned, notEndedWhere(now)), [{ eventDateTime: "asc" }, { id: "asc" }]),
					tableSegment("event", where("event", ...unpinned, endedWhere(now)), [{ eventDateTime: "desc" }, { id: "desc" }]),
				]
				: [mergedSegment(where("post", ...unpinned), where("event", ...unpinned), direction)]),
	];

	const pinScopeContent = scope && ("pageId" in scope ? { userId: null, pageId: scope.pageId } : { userId: scope.userId, pageId: null });
	const [paged, located, canPin] = await Promise.all([
		pageAcross(segments, query.page, COLLECTION_PAGE_SIZE),
		prisma.event.findFirst({
			where: collectionOf(place, viewer, { latitude: { not: null }, longitude: { not: null } }, "event") as Prisma.EventWhereInput,
			select: { id: true },
		}),
		pinScopeContent ? canPinContent(viewer.userId, pinScopeContent) : false,
	]);
	const [cards, pinnedCount] = await Promise.all([
		hydrate(paged.refs, (table, ids) => where(table, { id: { in: ids } })),
		scope && canPin ? otherPinnedCount(scope, {}) : null,
	]);

	return {
		query: { ...query, search, page: paged.page },		items: scope ? await withCanPin(cards, viewer.userId, scope) : cards,
		totalPages: paged.totalPages,
		hasLocationData: located !== null,
		pinnedCount,
	};
}

/** Explore and Events share one limit: every filter change and page is a request. */
const EXPLORE_RATE_LIMIT = { maxRequests: 120, windowMs: 60_000 };
const EXPLORE_BUSY_MESSAGE = "Too many requests. Please try again in a minute.";

/**
 * A page of the Explore place for Explore and Events. Over the rate limit, no query runs: the
 * page comes back empty with a message to show in place of results.
 */
export async function getExplorePage(
	viewer: ViewerContext,
	query: FilterParamState,
): Promise<{ data: CollectionPageData; unavailableMessage?: string }> {
	if (await isRateLimited(await headers(), "collection-page", EXPLORE_RATE_LIMIT)) {
		return {
			data: { query, items: [], totalPages: 1, hasLocationData: false, pinnedCount: null },
			unavailableMessage: EXPLORE_BUSY_MESSAGE,
		};
	}
	return { data: await getCollectionPage({ type: "EXPLORE" }, viewer, query) };
}
