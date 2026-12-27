// ⚠️ SERVER-ONLY: This file uses prisma (database client)
// Do not import this in client components! Only use in API routes, server components, or "use server" functions.

import { prisma } from "./prisma";
import type { EntityRef } from "./activity";
import type { FollowCounts } from "@/lib/types/profile";
import type { ConnectionItem } from "@/lib/types/connections";
import { cancelFollowRequest, followEdgeData, hasPendingFollowRequest, listPendingFollowTargets, requestOrCreateFollow } from "./requests";
import { followerColumns, followingColumns } from "./follow-edge";
import { assertCanManagePage } from "./permission";
import { DomainError } from "./domain-error";
import { isViewerProfile, profileRef, type ViewerContext } from "./visibility";

const followerUserSelect = {
	id: true,
	handle: true,
	displayName: true,
	avatarImageId: true,
	avatarImage: { select: { url: true } },
} as const;

const followingUserSelect = followerUserSelect;

const followingPageSelect = {
	id: true,
	handle: true,
	name: true,
	avatarImageId: true,
	avatarImage: { select: { url: true } },
} as const;

/** Users (and pages) who follow a given user */
export async function getUserFollowers(userId: string): Promise<ConnectionItem[]> {
	const rows = await prisma.follow.findMany({
		where: { followingUserId: userId },
		include: {
			follower: { select: followerUserSelect },
			followerPage: { select: followingPageSelect },
		},
		orderBy: { createdAt: "desc" },
	});

	return rows.map((row) => {
		if (row.followerPage) {
			return {
				id: row.id,
				type: "PAGE",
				followedAt: row.createdAt.toISOString(),
				user: null,
				page: row.followerPage,
			};
		}
		return {
			id: row.id,
			type: "USER",
			followedAt: row.createdAt.toISOString(),
			user: row.follower ?? null,
			page: null,
		};
	});
}

/** Users and pages that a given user follows */
export async function getUserFollowing(userId: string): Promise<ConnectionItem[]> {
	const rows = await prisma.follow.findMany({
		where: { followerId: userId },
		include: {
			followingUser: { select: followingUserSelect },
			followingPage: { select: followingPageSelect },
		},
		orderBy: { createdAt: "desc" },
	});

	return rows.map((row) => ({
		id: row.id,
		type: row.followingPage ? ("PAGE" as const) : ("USER" as const),
		followedAt: row.createdAt.toISOString(),
		user: row.followingUser ?? null,
		page: row.followingPage ?? null,
	}));
}

/** Users (and pages) who follow a given page */
export async function getPageFollowers(pageId: string): Promise<ConnectionItem[]> {
	const rows = await prisma.follow.findMany({
		where: { followingPageId: pageId },
		include: {
			follower: { select: followerUserSelect },
			followerPage: { select: followingPageSelect },
		},
		orderBy: { createdAt: "desc" },
	});

	return rows.map((row) => {
		if (row.followerPage) {
			return {
				id: row.id,
				type: "PAGE" as const,
				followedAt: row.createdAt.toISOString(),
				user: null,
				page: row.followerPage,
			};
		}
		return {
			id: row.id,
			type: "USER" as const,
			followedAt: row.createdAt.toISOString(),
			user: row.follower ?? null,
			page: null,
		};
	});
}

/** Users and pages that a given page follows */
export async function getPageFollowing(pageId: string): Promise<ConnectionItem[]> {
	const rows = await prisma.follow.findMany({
		where: { followerPageId: pageId },
		include: {
			followingUser: { select: followingUserSelect },
			followingPage: { select: followingPageSelect },
		},
		orderBy: { createdAt: "desc" },
	});

	return rows.map((row) => ({
		id: row.id,
		type: row.followingPage ? ("PAGE" as const) : ("USER" as const),
		followedAt: row.createdAt.toISOString(),
		user: row.followingUser ?? null,
		page: row.followingPage ?? null,
	}));
}

/** Follower / following counts for a profile — counts only, no rows fetched. */
export async function getFollowCounts(target: EntityRef): Promise<FollowCounts> {
	const [followers, following] = await Promise.all([
		prisma.follow.count({ where: followingColumns(target) }),
		prisma.follow.count({ where: followerColumns(target) }),
	]);
	return { followers, following };
}

/** Whether `follower` follows `target`, has a pending request, or neither — for one Follow button. */
export async function getFollowState(follower: EntityRef, target: EntityRef): Promise<"none" | "following" | "requested"> {
	const edge = await findFollowEdge(follower, target);
	const requested = edge ? false : await hasPendingFollowRequest(follower, target);
	return followStateOf(!!edge, requested);
}

/**
 * The Follow label the viewer sees on a profile, as the profile they speak as. Undefined when
 * signed out or on their own profile, so the button has nothing to show. Profile pages and the
 * locked event stub read this.
 */
export async function followStateFor(
	viewer: ViewerContext,
	type: "USER" | "PAGE",
	id: string,
): Promise<"none" | "following" | "requested" | undefined> {
	const follower = profileRef(viewer);
	if (!follower || isViewerProfile(viewer, { type, id })) return undefined;
	return getFollowState(follower, { type, id });
}

/**
 * Follow labels for many targets at once, as `follower`: one edge query limited to those targets,
 * plus the follower's pending requests. Search cards and suggestions read this, so a card's label
 * matches what its button does.
 */
export async function loadFollowStates(
	follower: EntityRef,
	targets: { userIds: string[]; pageIds: string[] },
): Promise<(target: EntityRef) => "none" | "following" | "requested"> {
	const { userIds, pageIds } = targets;
	if (userIds.length === 0 && pageIds.length === 0) return () => "none";
	const [edges, pending] = await Promise.all([
		prisma.follow.findMany({
			where: {
				...followerColumns(follower),
				OR: [
					...(userIds.length ? [{ followingUserId: { in: userIds } }] : []),
					...(pageIds.length ? [{ followingPageId: { in: pageIds } }] : []),
				],
			},
			select: { followingUserId: true, followingPageId: true },
		}),
		listPendingFollowTargets(follower),
	]);
	const key = (type: EntityRef["type"], id: string) => `${type}:${id}`;
	const followed = new Set(edges.map((e) => (e.followingUserId ? key("USER", e.followingUserId) : key("PAGE", e.followingPageId!))));
	const requested = new Set([...pending.userIds.map((id) => key("USER", id)), ...pending.pageIds.map((id) => key("PAGE", id))]);
	return (target) => followStateOf(followed.has(key(target.type, target.id)), requested.has(key(target.type, target.id)));
}

/** What the Follow button shows. A follow edge wins over a pending request; otherwise there is nothing. */
export function followStateOf(isFollowing: boolean, requested: boolean): "none" | "following" | "requested" {
	if (isFollowing) return "following";
	if (requested) return "requested";
	return "none";
}

/** `follower`'s follow edge to a target, if any. The follower is the profile the viewer is on. */
export function findFollowEdge(follower: EntityRef, target: EntityRef) {
	return prisma.follow.findFirst({ where: followEdgeData(follower, target), select: { id: true } });
}

export type FollowResult =
	| { ok: true; status: "followed" | "requested" }
	| { ok: false; reason: "self" | "not_found" | "already_following" };

/**
 * `follower` follows a user or page. A PRIVATE target gets a pending request instead of an edge
 * (see requestOrCreateFollow).
 */
export async function followTarget(follower: EntityRef, target: EntityRef): Promise<FollowResult> {
	if (target.type === follower.type && target.id === follower.id) return { ok: false, reason: "self" };

	const found = target.type === "USER"
		? await prisma.user.findUnique({ where: { id: target.id }, select: { id: true, profileVisibility: true } })
		: await prisma.page.findUnique({ where: { id: target.id }, select: { id: true, profileVisibility: true } });
	if (!found) return { ok: false, reason: "not_found" };

	if (await findFollowEdge(follower, target)) return { ok: false, reason: "already_following" };

	const { status } = await requestOrCreateFollow(
		follower,
		{ type: target.type, id: found.id, profileVisibility: found.profileVisibility },
	);
	return { ok: true, status };
}

/** `follower` unfollows a target, or cancels its pending follow request to it. */
export async function unfollowTarget(follower: EntityRef, target: EntityRef): Promise<{ ok: boolean }> {
	const follow = await findFollowEdge(follower, target);
	if (follow) {
		await prisma.follow.delete({ where: { id: follow.id } });
		return { ok: true };
	}
	return { ok: await cancelFollowRequest(follower, target) };
}

/** Which end of the edge `profile` must occupy for the delete to match. */
type FollowSide = "follower" | "followee";

/** Your own profile, or a page you manage. The message names the action the caller is attempting. */
async function assertOwnsProfile(actorId: string, profile: EntityRef, side: FollowSide): Promise<void> {
	if (profile.type === "USER") {
		if (profile.id !== actorId) {
			throw new DomainError(
				side === "followee"
					? "You can only remove followers from your own profile"
					: "You can only unfollow from your own profile",
				"forbidden",
			);
		}
		return;
	}
	await assertCanManagePage(actorId, profile.id);
}

/** The columns that tie this edge to `profile` on `side`. */
function followOwnerWhere(profile: EntityRef, side: FollowSide) {
	return side === "followee" ? followingColumns(profile) : followerColumns(profile);
}

/**
 * Delete one follow edge that belongs to `profile` on `side`. The id alone is not enough: the
 * where clause keeps it from deleting someone else's edge.
 */
async function deleteOwnedFollow(actorId: string, profile: EntityRef, followId: string, side: FollowSide): Promise<void> {
	await assertOwnsProfile(actorId, profile, side);
	const { count } = await prisma.follow.deleteMany({
		where: { id: followId, ...followOwnerWhere(profile, side) },
	});
	if (count === 0) throw new DomainError("Follow relationship not found", "not_found");
}

/**
 * Remove someone from `profile`'s followers (by follow edge id). Your own profile, or a page you
 * manage. The edge must point at `profile`, so an id can't be used to delete anyone else's follow.
 */
export async function removeFollower(actorId: string, profile: EntityRef, followId: string): Promise<void> {
	await deleteOwnedFollow(actorId, profile, followId, "followee");
}

/**
 * Drop a follow `profile` itself made (by follow edge id). Your own profile, or a page you manage.
 * The edge must have `profile` as the follower, so a page's Following list can't delete the
 * signed-in user's personal follow of the same target.
 */
export async function unfollowEdge(actorId: string, profile: EntityRef, followId: string): Promise<void> {
	await deleteOwnedFollow(actorId, profile, followId, "follower");
}
