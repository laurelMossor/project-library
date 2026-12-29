// ⚠️ SERVER-ONLY: Search — profiles, and the text clause the post and event lists share.
import { prisma } from "./prisma";
import { ProfileVisibility, type Prisma } from "@prisma/client";
import type { SearchResultItem } from "@/lib/types/search";
import { loadFollowStates } from "./follow";
import { followerColumns, followingColumns } from "./follow-edge";
import type { EntityRef } from "./activity";
import { profileListWhere, profileRef, profileSuggestionWhere, UNAUTHED_VIEWER, type ViewerContext } from "./visibility";
import { escapeLike } from "@/lib/utils/text";

/**
 * A post or event list's search, as clauses for its `AND`: the title or content contains the text,
 * or it has one of `matchedTags` (from `matchingTags([search])`). Empty when there is no search,
 * so the list's own filter stands alone.
 */
export function contentSearchClauses(search: string | undefined, matchedTags: string[] = []) {
	if (!search) return [];
	// Prisma's `contains` is a LIKE that leaves `%` and `_` as wildcards, so they're escaped here.
	const text = escapeLike(search);
	return [{ OR: [
		{ title: { contains: text, mode: "insensitive" as const } },
		{ content: { contains: text, mode: "insensitive" as const } },
		...(matchedTags.length > 0 ? [{ tags: { hasSome: matchedTags } }] : []),
	] }];
}

/**
 * The topic values on any post or event that contain one of `terms`, ignoring case. Prisma can't
 * say "contains" on a `String[]`, so this finds the values and `hasSome` does the rest. Returns
 * distinct values, bounded by how many topics exist, not by how many rows match. Scans both
 * tables' tags without an index, until topics get their own table.
 */
export async function matchingTags(terms: string[]): Promise<string[]> {
	const patterns = terms.map((t) => t.trim()).filter(Boolean).map((t) => `%${escapeLike(t)}%`);
	if (patterns.length === 0) return [];
	const rows = await prisma.$queryRaw<{ tag: string }[]>`
		SELECT DISTINCT tag FROM (
			SELECT unnest(tags) AS tag FROM posts
			UNION ALL
			SELECT unnest(tags) AS tag FROM events
		) t
		WHERE tag ILIKE ANY (${patterns}::text[])`;
	return rows.map((r) => r.tag);
}

// PRIVATE profiles are discoverable in search but render as identity-only stubs — their
// headline/interests must not ride along. (See the LOCKED profile stub.)
const isPrivate = (v: ProfileVisibility) => v === ProfileVisibility.PRIVATE;

const searchUserFields = {
	id: true,
	handle: true,
	displayName: true,
	headline: true,
	interests: true,
	profileVisibility: true,
	avatarImageId: true,
	avatarImage: { select: { url: true } },
} as const;

const searchPageFields = {
	id: true,
	handle: true,
	name: true,
	headline: true,
	interests: true,
	profileVisibility: true,
	avatarImageId: true,
	avatarImage: { select: { url: true } },
} as const;

type SearchUserRow = Prisma.UserGetPayload<{ select: typeof searchUserFields }>;
type SearchPageRow = Prisma.PageGetPayload<{ select: typeof searchPageFields }>;

function toUserResult(u: SearchUserRow): SearchResultItem {
	return {
		type: "user",
		id: u.id,
		handle: u.handle,
		name: u.displayName ?? u.handle,
		headline: isPrivate(u.profileVisibility) ? null : u.headline,
		interests: isPrivate(u.profileVisibility) ? [] : u.interests,
		profileVisibility: u.profileVisibility,
		avatarImageId: u.avatarImageId,
		avatarImage: u.avatarImage,
	};
}

function toPageResult(p: SearchPageRow): SearchResultItem {
	return {
		type: "page",
		id: p.id,
		handle: p.handle,
		name: p.name,
		headline: isPrivate(p.profileVisibility) ? null : p.headline,
		interests: isPrivate(p.profileVisibility) ? [] : p.interests,
		profileVisibility: p.profileVisibility,
		avatarImageId: p.avatarImageId,
		avatarImage: p.avatarImage,
	};
}

type SearchProfilesOptions = {
	type?: "user" | "page" | "all";
	limit?: number;
	viewer?: ViewerContext;
};

export async function searchProfiles(
	query: string,
	{ type = "all", limit = 12, viewer = UNAUTHED_VIEWER }: SearchProfilesOptions = {}
): Promise<SearchResultItem[]> {
	if (query.length < 2) return [];

	const filter = { contains: query, mode: "insensitive" as const };

	const results: SearchResultItem[] = [];

	if (type === "all" || type === "user") {
		const users = await prisma.user.findMany({
			where: {
				AND: [
					profileListWhere("USER", viewer),
					{
						OR: [
							{ handle: filter },
							{ displayName: filter },
							{ firstName: filter },
							{ lastName: filter },
						],
					},
				],
			},
			select: searchUserFields,
			take: limit,
			orderBy: { displayName: "asc" },
		});

		results.push(...users.map(toUserResult));
	}

	if (type === "all" || type === "page") {
		const pages = await prisma.page.findMany({
			where: {
				AND: [
					profileListWhere("PAGE", viewer),
					{
						OR: [
							{ handle: filter },
							{ name: filter },
						],
					},
				],
			},
			select: searchPageFields,
			take: limit,
			orderBy: { name: "asc" },
		});

		results.push(...pages.map(toPageResult));
	}

	return withFollowState(profileRef(viewer), results.slice(0, limit));
}

/** A search card as the profile it names. */
const cardRef = (item: { type: "user" | "page"; id: string }): EntityRef => ({ type: item.type === "user" ? "USER" : "PAGE", id: item.id });

/** Each card's Follow label is the searching profile's, so the button doesn't ask again. */
async function withFollowState(
	follower: EntityRef | null,
	items: SearchResultItem[],
): Promise<SearchResultItem[]> {
	if (!follower || items.length === 0) return items;
	const stateOf = await loadFollowStates(follower, {
		userIds: items.filter((i) => i.type === "user").map((i) => i.id),
		pageIds: items.filter((i) => i.type === "page").map((i) => i.id),
	});
	return items.map((item) => ({ ...item, followState: stateOf(cardRef(item)) }));
}

/**
 * Profiles that share a follow edge with `identity` in either direction (it follows them, or they
 * follow it) — the "people you know" list for picking group members. Same result shape, profile-list
 * gate, and PRIVATE stub-stripping as `searchProfiles`. `identity` itself is never included. Bounded to
 * the most recent `limit` edges so a page with thousands of followers stays cheap.
 */
export async function getFollowConnectedProfiles(
	identity: { type: "user" | "page"; id: string },
	viewer: ViewerContext = UNAUTHED_VIEWER,
	limit = 50,
): Promise<SearchResultItem[]> {
	const self = cardRef(identity);
	const edges = await prisma.follow.findMany({
		where: { OR: [followerColumns(self), followingColumns(self)] },
		select: { followerId: true, followerPageId: true, followingUserId: true, followingPageId: true },
		orderBy: { createdAt: "desc" },
		take: limit,
	});

	const userIds = new Set<string>();
	const pageIds = new Set<string>();
	for (const e of edges) {
		for (const [uid, pid] of [[e.followerId, e.followerPageId], [e.followingUserId, e.followingPageId]]) {
			if (uid && !(identity.type === "user" && uid === identity.id)) userIds.add(uid);
			if (pid && !(identity.type === "page" && pid === identity.id)) pageIds.add(pid);
		}
	}

	const [users, pages] = await Promise.all([
		userIds.size
			? prisma.user.findMany({
				where: { AND: [profileListWhere("USER", viewer), { id: { in: [...userIds] } }] },
				select: searchUserFields,
				orderBy: { displayName: "asc" },
				take: limit,
			})
			: [],
		pageIds.size
			? prisma.page.findMany({
				where: { AND: [profileListWhere("PAGE", viewer), { id: { in: [...pageIds] } }] },
				select: searchPageFields,
				orderBy: { name: "asc" },
				take: limit,
			})
			: [],
	]);
	return [...users.map(toUserResult), ...pages.map(toPageResult)].slice(0, limit);
}

// ---------------------------------------------------------------------------
// Suggestions — "who's on the app", shown on Find people before anyone types.
// ---------------------------------------------------------------------------

/** Upper bound on candidate ids read per kind. Plenty for beta; revisit with a real ranking. */
const SUGGESTION_CANDIDATE_CAP = 2000;

export type SuggestionCandidate = { type: "user" | "page"; id: string; followed: boolean };

/**
 * Pick `count` candidates at random, profiles the viewer doesn't follow first. Within each group the
 * order is a uniform shuffle. Pure (the random source is injectable) so the rule is testable.
 */
export function pickSuggestions(
	candidates: SuggestionCandidate[],
	count: number,
	random: () => number = Math.random,
): SuggestionCandidate[] {
	const shuffle = <T,>(items: T[]): T[] => {
		const out = [...items];
		for (let i = out.length - 1; i > 0; i--) {
			const j = Math.floor(random() * (i + 1));
			[out[i], out[j]] = [out[j], out[i]];
		}
		return out;
	};
	return [
		...shuffle(candidates.filter((c) => !c.followed)),
		...shuffle(candidates.filter((c) => c.followed)),
	].slice(0, count);
}

/**
 * A few people and pages to show before any search: PUBLIC profiles only (`profileSuggestionWhere`),
 * never the viewer's own profile, those they don't already follow first. Works for an anonymous
 * viewer (nothing is excluded or followed). Follow labels use `profileRef(viewer)`, so acting as a
 * page counts that page's follows.
 */
export async function suggestProfiles(
	viewer: ViewerContext = UNAUTHED_VIEWER,
	count = 5,
): Promise<SearchResultItem[]> {
	const follower = profileRef(viewer);
	const [userIds, pageIds] = await Promise.all([
		prisma.user.findMany({
			where: {
				AND: [
					profileSuggestionWhere("USER"),
					{ setupCompletedAt: { not: null } },
					follower?.type === "USER" ? { id: { not: follower.id } } : {},
				],
			},
			select: { id: true },
			take: SUGGESTION_CANDIDATE_CAP,
		}),
		prisma.page.findMany({
			where: {
				AND: [
					profileSuggestionWhere("PAGE"),
					viewer.memberPageIds.length ? { id: { notIn: viewer.memberPageIds } } : {},
				],
			},
			select: { id: true },
			take: SUGGESTION_CANDIDATE_CAP,
		}),
	]);
	// Labels for the candidates only — never every follow this profile has.
	const stateOf = follower
		? await loadFollowStates(follower, { userIds: userIds.map((u) => u.id), pageIds: pageIds.map((p) => p.id) })
		: () => "none" as const;

	const picked = pickSuggestions(
		[
			...userIds.map((u) => ({ type: "user" as const, id: u.id })),
			...pageIds.map((p) => ({ type: "page" as const, id: p.id })),
		].map((c) => ({ ...c, followed: stateOf(cardRef(c)) === "following" })),
		count,
	);
	if (picked.length === 0) return [];

	const [users, pages] = await Promise.all([
		prisma.user.findMany({
			where: { id: { in: picked.filter((c) => c.type === "user").map((c) => c.id) } },
			select: searchUserFields,
		}),
		prisma.page.findMany({
			where: { id: { in: picked.filter((c) => c.type === "page").map((c) => c.id) } },
			select: searchPageFields,
		}),
	]);
	const byKey = new Map<string, SearchResultItem>([
		...users.map((u): [string, SearchResultItem] => [`user:${u.id}`, toUserResult(u)]),
		...pages.map((p): [string, SearchResultItem] => [`page:${p.id}`, toPageResult(p)]),
	]);
	// Keep the picked order (unfollowed first); a row deleted between the two reads just drops out.
	// followState rides along so each card doesn't ask again.
	return picked.flatMap((c) => {
		const item = byKey.get(`${c.type}:${c.id}`);
		return item ? [{ ...item, followState: stateOf(cardRef(c)) }] : [];
	});
}
