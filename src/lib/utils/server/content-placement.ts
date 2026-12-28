// ⚠️ SERVER-ONLY: the single place a post or event decides where it lives and who is speaking.
//
// pageId     = where it lives, and therefore its audience (visibility is inherited from there).
// asPageId   = who is speaking. Null means the author. When set it equals pageId.
// userId     = the human author, always.
//
// Create and PATCH routes call this instead of branching on pageId themselves.

import { ResourceType } from "@prisma/client";
import { canPostAsPage, getUserPermission } from "./permission";
import { prisma } from "./prisma";
import { canPostToPage } from "@/lib/const/roles";
import { DomainError } from "./domain-error";
import type { EntityRef } from "./activity";

/** Who is speaking for a post, event or comment: the page when written as one, else the human author. */
export function speakerRef(userId: string, asPageId: string | null): EntityRef {
	return asPageId ? { type: "PAGE", id: asPageId } : { type: "USER", id: userId };
}

/** The profile a post or event is posted to: its page, or the author's own profile. Its Content Visibility is the setting it takes. */
export function profilePostedOn(item: { userId: string; pageId: string | null }): EntityRef {
	return item.pageId ? { type: "PAGE", id: item.pageId } : { type: "USER", id: item.userId };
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

type PlacementInput = {
	asPageId?: string | null;
	pageId?: string | null;
	showOnAuthorProfile?: boolean | null;
	/** A reply or update copies its parent's placement. Voice and audience are not chosen again. */
	parent?: ContentPlacement | null;
};

/**
 * Where it lives and who is speaking, before asking whether this person may post there.
 * - parent → its placement, as is.
 * - asPageId set → speaking as that page; it also lives there; never on the author's profile.
 * - pageId only → posting TO that page, as the author.
 * - neither → a personal post.
 */
function placementFor(input: PlacementInput): ContentPlacement {
	if (input.parent) {
		return {
			pageId: input.parent.pageId,
			asPageId: input.parent.asPageId,
			showOnAuthorProfile: input.parent.showOnAuthorProfile,
		};
	}
	const asPageId = input.asPageId || null;
	if (asPageId) return { pageId: asPageId, asPageId, showOnAuthorProfile: false };
	const pageId = input.pageId || null;
	if (pageId) return { pageId, asPageId: null, showOnAuthorProfile: input.showOnAuthorProfile === true };
	return { pageId: null, asPageId: null, showOnAuthorProfile: false };
}

/**
 * Why this person may not post there now, or null when they may. As a page needs ADMIN/EDITOR; to
 * a page needs a role the page lets post (R8). Pages call it to say so before a publish is tried.
 * Not `postedOnProfileFor` (visibility.ts): that asks whether the visibility picker shows at all.
 */
export async function postingRefusal(userId: string, placement: ContentPlacement): Promise<string | null> {
	if (placement.asPageId) {
		return (await canPostAsPage(userId, placement.asPageId)) ? null : "You don't have permission to post as this page";
	}
	if (placement.pageId) {
		const [role, page] = await Promise.all([
			getUserPermission(userId, placement.pageId, ResourceType.PAGE),
			prisma.page.findUnique({ where: { id: placement.pageId }, select: { allowMemberPosts: true } }),
		]);
		if (!canPostToPage(role, !!page?.allowMemberPosts)) return "You don't have permission to post to this page";
	}
	return null;
}

async function assertMayPostAt(userId: string, placement: ContentPlacement): Promise<void> {
	const refusal = await postingRefusal(userId, placement);
	if (refusal) throw new PlacementForbiddenError(refusal);
}

/**
 * Resolve where a piece of content lives and who is speaking, and check this person may post
 * there. One check for a new post, a reply or update (which keeps its parent's placement), a move,
 * and a publish.
 */
export async function resolveContentPlacement(userId: string, input: PlacementInput): Promise<ContentPlacement> {
	const placement = placementFor(input);
	await assertMayPostAt(userId, placement);
	return placement;
}
