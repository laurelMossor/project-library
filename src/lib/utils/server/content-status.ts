// ⚠️ SERVER-ONLY: the single place a post or event's draft → published lifecycle is decided.
//
// Publishing is one-way: a published post or event never goes back to DRAFT. Everything that hangs
// off "this just went live" (page-member notifications today) relies on that, so it fires once.

import type { PostStatus, EventStatus } from "@prisma/client";
import { DomainError } from "./domain-error";

type ContentStatus = PostStatus | EventStatus;

/**
 * Check a requested status change against the stored one, and report whether this write publishes.
 * `from` is null for a create. `to` undefined means the write leaves status alone.
 * `parentStatus` is the status of what an update or reply belongs to, null for top-level content.
 * Throws on PUBLISHED → DRAFT, and on publishing an update or reply while its parent is a draft:
 * a draft parent can still change who sees it, and a published child must not change with it.
 */
export function assertStatusTransition(
	from: ContentStatus | null,
	to: ContentStatus | undefined,
	parentStatus: ContentStatus | null = null,
): { publishes: boolean } {
	if (from === "PUBLISHED" && to === "DRAFT") {
		throw new DomainError("A published post or event can't go back to draft");
	}
	const publishes = to === "PUBLISHED" && from !== "PUBLISHED";
	if (publishes && parentStatus === "DRAFT") {
		throw new DomainError("Publish what this updates first.");
	}
	return { publishes };
}
