// ⚠️ SERVER-ONLY: which posts hang off a parent — one definition for every cascade that keeps
// children in step with their parent (a Content Visibility change in visibility.ts, a draft
// parent's placement and visibility in content-changes.ts `copyToUpdates`).
// Pure: no Prisma client, so both layers can use it without an import cycle.

import type { Prisma } from "@prisma/client";

/**
 * The posts under a parent, as `post.updateMany` where-clauses (one per clause, since a post is
 * an event update XOR a reply, INV-1):
 * - events → their updates, and the replies to those updates;
 * - a post → its replies (updates are one level deep, so that is complete).
 */
export function descendantPostsWhere(
	parent: { type: "EVENT"; ids: string[] } | { type: "POST"; id: string },
): Prisma.PostWhereInput[] {
	if (parent.type === "POST") return [{ parentPostId: parent.id }];
	if (parent.ids.length === 0) return [];
	const eventId = { in: parent.ids };
	return [{ eventId }, { parentPost: { eventId } }];
}
