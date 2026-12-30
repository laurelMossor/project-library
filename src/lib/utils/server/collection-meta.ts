// ⚠️ SERVER-ONLY: a collection card's meta: its update and comment counts and its latest update.
import { prisma } from "./prisma";

type RecentUpdate = { id: string; title: string | null; content: string; createdAt: Date };
export type CardCounts = { updates: number; comments: number };

const NO_COUNTS: CardCounts = { updates: 0, comments: 0 };

/**
 * Update and comment counts for these posts or events, two grouped reads off the
 * (parentPostId | eventId, createdAt) and (postId | eventId, createdAt) indexes. Updates count
 * when published; comments have no status, so all count. A card with none is absent: read it
 * with `countsFor`.
 */
export async function collectionCounts(kind: "post" | "event", ids: string[]): Promise<Map<string, CardCounts>> {
	const counts = new Map<string, CardCounts>();
	if (ids.length === 0) return counts;
	const add = (id: string | null, key: keyof CardCounts, n: number) => {
		if (!id) return;
		counts.set(id, { ...(counts.get(id) ?? NO_COUNTS), [key]: n });
	};
	if (kind === "post") {
		const [updates, comments] = await Promise.all([
			prisma.post.groupBy({ by: ["parentPostId"], where: { parentPostId: { in: ids }, status: "PUBLISHED" }, _count: { _all: true } }),
			prisma.comment.groupBy({ by: ["postId"], where: { postId: { in: ids } }, _count: { _all: true } }),
		]);
		for (const row of updates) add(row.parentPostId, "updates", row._count._all);
		for (const row of comments) add(row.postId, "comments", row._count._all);
	} else {
		const [updates, comments] = await Promise.all([
			prisma.post.groupBy({ by: ["eventId"], where: { eventId: { in: ids }, status: "PUBLISHED" }, _count: { _all: true } }),
			prisma.comment.groupBy({ by: ["eventId"], where: { eventId: { in: ids } }, _count: { _all: true } }),
		]);
		for (const row of updates) add(row.eventId, "updates", row._count._all);
		for (const row of comments) add(row.eventId, "comments", row._count._all);
	}
	return counts;
}

export const countsFor = (counts: Map<string, CardCounts>, id: string): CardCounts => counts.get(id) ?? NO_COUNTS;

/**
 * The card-meta half of a collection card: the counts and the single most recent update.
 * Callers strip `updates` from the row and merge this in.
 */
export function toCollectionMeta(counts: CardCounts, updates: RecentUpdate[]) {
	return {
		_count: { updates: counts.updates, comments: counts.comments },
		recentUpdate: updates[0] ?? null,
	};
}
