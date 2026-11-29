// ⚠️ SERVER-ONLY: the polymorphic Follow columns for a profile — the one mapping from a profile to
// `followerId`/`followerPageId` and `followingUserId`/`followingPageId`. Pure (no Prisma, type-only
// imports), so any layer can use it, the visibility layer included, without an import cycle.

import type { EntityRef } from "./activity";

/** The follower side of an edge: the person, or the page (never both). */
export function followerColumns(profile: EntityRef): { followerId: string | null; followerPageId: string | null } {
	return {
		followerId: profile.type === "USER" ? profile.id : null,
		followerPageId: profile.type === "PAGE" ? profile.id : null,
	};
}

/** The followed side of an edge: the user, or the page (never both). */
export function followingColumns(profile: EntityRef): { followingUserId: string | null; followingPageId: string | null } {
	return {
		followingUserId: profile.type === "USER" ? profile.id : null,
		followingPageId: profile.type === "PAGE" ? profile.id : null,
	};
}
