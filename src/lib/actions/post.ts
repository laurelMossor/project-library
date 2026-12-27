"use server";

import { authedAction, speakingAction, requireId } from "@/lib/utils/server/action";
import { DomainError } from "@/lib/utils/server/domain-error";
import { createPost, removePost, updatePost } from "@/lib/utils/server/post";
import type { PostUpdateData } from "@/lib/types/post";
import { viewerContextFor } from "@/lib/utils/server/visibility";
import { logAction } from "@/lib/utils/server/log";
import { draftPlacement, type DraftTarget } from "@/lib/utils/draft-placement";

/**
 * Start an empty draft — the /posts/new entry point. Returns its id. It speaks as the profile the
 * session is on; `to` places it (see draftPlacement), and createPost checks the placement.
 */
export const createDraftPostAction = speakingAction(
	async (viewer, input: DraftTarget & { as: string | null; eventTimezone?: string }): Promise<string> => {
		const to = typeof input?.to === "string" ? input.to : null;
		const placement = draftPlacement(to, viewer.actingPageId);
		if (!placement) throw new DomainError("Switch to yourself to post there.", "forbidden");
		const post = await createPost(viewer.userId, { content: "", ...placement, isDraft: true });
		logAction("post.created", viewer.userId, { postId: post.id, pageId: post.pageId ?? undefined, isReply: false });
		return post.id;
	},
	// The caller navigates to the new draft, so there is nothing on screen to refresh.
	{ refresh: false },
);

/** Edit, publish, re-place, or pin a post. */
export const updatePostAction = authedAction(
	async (ctx, input: { id: string; data: PostUpdateData }) => {
		if (!input?.data || typeof input.data !== "object") throw new DomainError("Invalid post update");
		await updatePost(await viewerContextFor(ctx), requireId(input.id, "post"), input.data);
	},
);

/**
 * Delete a post (author, or a manager of the page it lives on). No refresh: the caller
 * navigates away, and refreshing the deleted post's own page would render a 404 first.
 */
export const deletePostAction = authedAction(
	async (ctx, input: { id: string }) => {
		await removePost(await viewerContextFor(ctx), requireId(input?.id, "post"));
	},
	{ refresh: false },
);
