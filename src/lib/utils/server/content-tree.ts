// ⚠️ SERVER-ONLY: which posts hang off a parent — one definition for every cascade that keeps
// children in step with their parent (a Content Visibility change in visibility.ts
// `applyContentSettingChange`, a draft parent's placement and visibility in content-changes.ts
// `copyToUpdates`).
// Pure: no Prisma client, so both layers can use it without an import cycle.

import type { Prisma } from "@prisma/client";

/**
 * The posts under the parents a where-clause matches, as `post.updateMany` where-clauses (one per
 * clause, since a post is an event update XOR a reply, INV-1):
 * - events → their updates, and the replies to those updates;
 * - posts → their replies (updates are one level deep, so that is complete).
 */
export function descendantPostsWhere(
	parent: { type: "EVENT"; where: Prisma.EventWhereInput } | { type: "POST"; where: Prisma.PostWhereInput },
): Prisma.PostWhereInput[] {
	// One parent by id (a draft's own save): compare the indexed column, no join.
	const id = onlyId(parent.where);
	if (parent.type === "POST") return [id ? { parentPostId: id } : { parentPost: { is: parent.where } }];
	if (id) {
		const eventId = { in: [id] };
		return [{ eventId }, { parentPost: { eventId } }];
	}
	return [{ event: { is: parent.where } }, { parentPost: { is: { event: { is: parent.where } } } }];
}

function onlyId(where: Prisma.EventWhereInput | Prisma.PostWhereInput): string | null {
	const keys = Object.keys(where);
	return keys.length === 1 && typeof where.id === "string" ? where.id : null;
}
