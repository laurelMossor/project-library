// ⚠️ SERVER-ONLY: the single place a post or event decides where it lives and who is speaking.
//
// pageId     = where it lives, and therefore its audience (visibility is inherited from there).
// asPageId   = who is speaking. Null means the author. When set it equals pageId.
// userId     = the human author, always.
//
// Create and PATCH routes call this instead of branching on pageId themselves.

import { ResourceType, type Prisma } from "@prisma/client";
import { descendantPostsWhere } from "./content-tree";
import { canPostAsPage, getUserPermission } from "./permission";
import { prisma } from "./prisma";
import { canPostToPage } from "@/lib/const/roles";
import { DomainError } from "./domain-error";
import type { EntityRef } from "./activity";

/** Who is speaking for a post, event or comment: the page when written as one, else the human author. */
export function speakerRef(userId: string, asPageId: string | null): EntityRef {
	return asPageId ? { type: "PAGE", id: asPageId } : { type: "USER", id: userId };
}

/** Caller/client-fixable placement problem. Routes map this to a 400. */
export class PlacementError extends DomainError {}

/** The caller is not allowed to post to or as this page. Routes map this to a 403. */
export class PlacementForbiddenError extends PlacementError {
	constructor(message: string) {
		super(message, "forbidden");
	}
}

export type ContentPlacement = {
	pageId: string | null;
	asPageId: string | null;
	showOnAuthorProfile: boolean;
};

/**
 * Copy a draft parent's placement onto the posts under it (descendantPostsWhere): a post's replies,
 * or an event's updates and their replies. Runs whenever the parent's placement is set — even when
 * the page stays put — so a voice change ("as the page" → "to the page") doesn't leave children
 * speaking as the old voice. Only the three placement columns: visibility follows the audience and
 * is re-derived separately (syncDescendantVisibility), only when the page changes.
 */
export async function copyPlacementToDescendants(
	tx: Prisma.TransactionClient,
	parent: { type: "POST" | "EVENT"; id: string },
	placement: ContentPlacement,
): Promise<void> {
	const data = { pageId: placement.pageId, asPageId: placement.asPageId, showOnAuthorProfile: placement.showOnAuthorProfile };
	const descendants = parent.type === "POST" ? { type: "POST" as const, id: parent.id } : { type: "EVENT" as const, ids: [parent.id] };
	for (const where of descendantPostsWhere(descendants)) await tx.post.updateMany({ where, data });
}

type PlacementInput = {
	asPageId?: string | null;
	pageId?: string | null;
	showOnAuthorProfile?: boolean | null;
	/** A reply copies its parent's placement. Voice and audience are not chosen again. */
	parent?: ContentPlacement | null;
};

/**
 * Resolve where a piece of content lives and who is speaking.
 * - asPageId set → speaking as that page; it also lives there; never on the author's profile.
 * - pageId only → posting TO that page, as the author. Requires canPostToPage.
 * - neither → a personal post.
 */
export async function resolveContentPlacement(userId: string, input: PlacementInput): Promise<ContentPlacement> {
	if (input.parent) {
		return {
			pageId: input.parent.pageId,
			asPageId: input.parent.asPageId,
			showOnAuthorProfile: input.parent.showOnAuthorProfile,
		};
	}

	const asPageId = input.asPageId || null;
	if (asPageId) {
		if (!(await canPostAsPage(userId, asPageId))) {
			throw new PlacementForbiddenError("You don't have permission to post as this page");
		}
		return { pageId: asPageId, asPageId, showOnAuthorProfile: false };
	}

	const pageId = input.pageId || null;
	if (pageId) {
		const [role, page] = await Promise.all([
			getUserPermission(userId, pageId, ResourceType.PAGE),
			prisma.page.findUnique({ where: { id: pageId }, select: { allowMemberPosts: true } }),
		]);
		if (!canPostToPage(role, !!page?.allowMemberPosts)) {
			throw new PlacementForbiddenError("You don't have permission to post to this page");
		}
		return {
			pageId,
			asPageId: null,
			showOnAuthorProfile: input.showOnAuthorProfile === true,
		};
	}

	return { pageId: null, asPageId: null, showOnAuthorProfile: false };
}
