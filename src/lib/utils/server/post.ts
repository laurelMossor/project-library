// ⚠️ SERVER-ONLY: This file uses prisma (database client)
// Do not import this in client components! Only use in API routes, server components, or "use server" functions.

import { ContentVisibility, type Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import type { PostItem, PostCollectionItem, PostCreateInput } from "@/lib/types/post";
import { postCollectionFields, postWithUserFields, toCollectionMeta } from "./fields";
import { getImagesForTargetsBatch, deleteAllAttachmentsForTarget } from "./image-attachment";
import { COLLECTION_TYPES } from "@/lib/types/collection";
import type { ViewerContext } from "./visibility";
import { collectionOf, postsOnExplore, profileSettings, requireViewableEvent, requireViewablePost, whereVisibleTo, withCanEdit } from "./visibility";
import { contentSearchClauses } from "./search";
import type { ListPaging } from "@/lib/utils/paging";
import type { EntityRef } from "./activity";
import { canEditContent, canModerateContent, contentAuthority, eventAuthority } from "./permission";
import { withCanPin } from "./pin";
import { PlacementError, PlacementForbiddenError, profilePostedOn, resolveContentPlacement, type ContentPlacement } from "./content-placement";
import { decideContentChange, parseContentChange, saveContentChange, type ContentItem } from "./content-changes";
import type { PostText } from "@/lib/types/content-change";
import { DomainError } from "./domain-error";
import { validatePostData } from "@/lib/validations";
import { cleanTags } from "@/lib/utils/text";

/**
 * Updates of one parent. Null when the parent itself can't be opened (404).
 * The updates go through the same rule, so a draft update doesn't leak.
 */
export async function getUpdates(
	parent: { type: "POST" | "EVENT"; id: string },
	viewer: ViewerContext,
): Promise<PostItem[] | null> {
	const viewable = parent.type === "POST"
		? await requireViewablePost(parent.id, viewer)
		: await requireViewableEvent(parent.id, viewer);
	if (!viewable) return null;
	const posts = await prisma.post.findMany({
		where: whereVisibleTo(viewer, parent.type === "POST" ? { parentPostId: parent.id } : { eventId: parent.id }),
		orderBy: { createdAt: "desc" },
		select: postWithUserFields,
	});
	return posts as PostItem[];
}

/** One post, already gated. Null when it's missing or this viewer can't open it. */
export async function getPostVisibleTo(id: string, viewer: ViewerContext) {
	return prisma.post.findFirst({
		where: whereVisibleTo(viewer, { id }),
		select: postWithUserFields,
	});
}

/** A profile's top-level posts: what belongs there, and what this viewer may see. */
export async function getPosts(profile: EntityRef, viewer: ViewerContext): Promise<PostCollectionItem[]> {
	const posts = await prisma.post.findMany({
		where: collectionOf(profile, viewer, { parentPostId: null, eventId: null }),
		select: postCollectionFields,
		orderBy: { createdAt: "desc" },
	});
	const scope = profile.type === "PAGE" ? { pageId: profile.id } : { userId: profile.id };
	return withCanEdit(await withCanPin(await toCollectionPosts(posts), viewer.userId, scope), viewer, "post");
}

/** Explore's posts, newest first, a page at a time. */
export async function listExplorePosts({ search, limit, offset }: ListPaging): Promise<PostCollectionItem[]> {
	const posts = await prisma.post.findMany({
		where: { AND: [postsOnExplore(), ...contentSearchClauses(search)] },
		select: postCollectionFields,
		orderBy: { createdAt: "desc" },
		take: limit,
		...(offset !== undefined ? { skip: offset } : {}),
	});
	return toCollectionPosts(posts);
}

type PostCollectionRow = Prisma.PostGetPayload<{ select: typeof postCollectionFields }>;

/** Post rows as collection cards, with their images. */
async function toCollectionPosts(posts: PostCollectionRow[]) {
	const imagesMap = await getImagesForTargetsBatch("POST", posts.map((p) => p.id));
	// Collections hold top-level posts only, which always have an author (tombstones are event updates).
	return posts.flatMap(({ _count, updates, userId, user, ...p }) => userId === null || user === null ? [] : [{
		...p,
		userId,
		user,
		type: COLLECTION_TYPES.POST as "post",
		images: imagesMap.get(p.id) || [],
		...toCollectionMeta({ _count, updates }),
	}]);
}

/**
 * Thrown for caller/client-fixable problems (bad references, missing permission,
 * invariant violations). Routes map this to a 400; anything else is a 500.
 */
export class PostInputError extends DomainError {}

/** Placement was refused because the caller may not post there. Routes map this to a 403. */
export class PostForbiddenError extends PostInputError {
	constructor(message: string) {
		super(message, "forbidden");
	}
}

type CreatePostData = PostCreateInput & {
	topics?: string[];
	/** Draft creation (from /posts/new) allows empty content. */
	isDraft?: boolean;
};

const parentFields = { userId: true, pageId: true, asPageId: true, showOnAuthorProfile: true, contentVisibility: true } as const;

/**
 * The post or event a reply or update hangs off, once this person may add to it, and the
 * placement it takes. Null for a top-level post. `fromEvent`: an event update, whose placement is
 * final — it always speaks as its author, on the event's page, and any host may post one (§5.5).
 */
async function parentOf(userId: string, data: CreatePostData): Promise<(ContentPlacement & { contentVisibility: ContentVisibility; fromEvent: boolean }) | null> {
	if (data.parentPostId) {
		const parentPost = await prisma.post.findUnique({
			where: { id: data.parentPostId },
			select: { ...parentFields, parentPostId: true, eventId: true },
		});
		if (!parentPost) throw new PostInputError("Parent post not found");
		if (parentPost.parentPostId) throw new PostInputError("Cannot nest posts more than one level deep");
		if (parentPost.eventId) throw new PostInputError("Can't reply to an event update");
		if (!(await canEditContent(userId, contentAuthority(parentPost)))) throw new PostInputError("You can only add updates to your own posts");
		const { eventId: _eventId, parentPostId: _parentPostId, userId: _userId, ...placement } = parentPost;
		return { ...placement, fromEvent: false };
	}
	if (data.eventId) {
		const event = await prisma.event.findUnique({
			where: { id: data.eventId },
			select: { id: true, userId: true, pageId: true, asPageId: true, contentVisibility: true, status: true, cancelledAt: true },
		});
		if (!event) throw new PostInputError("Event not found");
		if (event.status !== "PUBLISHED") throw new PostInputError("Updates can only be posted on a published event");
		if (event.cancelledAt) throw new PostInputError("This event was cancelled");
		if (!(await canEditContent(userId, eventAuthority(event)))) throw new PostForbiddenError("You can only add updates to your own events");
		return { pageId: event.pageId, asPageId: null, showOnAuthorProfile: false, contentVisibility: event.contentVisibility, fromEvent: true };
	}
	return null;
}

/**
 * Create a post — the single guarded write path for post creation. Standalone, on a page,
 * an event update, or a reply. Enforces the invariants at the choke point rather than in
 * each route (INV-1/2/3/8): a post is an event-update XOR a reply; replies are one level
 * deep and inherit their parent's page; page-authored posts require ADMIN/EDITOR.
 */
export async function createPost(
	userId: string,
	data: CreatePostData
): Promise<PostItem> {
	// INV-1: a post is an event update XOR a reply, never both.
	if (data.eventId && data.parentPostId) {
		throw new PostInputError("A post cannot be both an event update and a reply");
	}

	// Draft creation may start empty; everything else is checked like any post (content, limits, tags).
	const tags = cleanTags(data.tags);
	if (!data.isDraft) {
		const check = validatePostData({ ...data, tags });
		if (!check.valid) throw new PostInputError(check.error ?? "Invalid post");
	}

	// A reply or event update copies its parent's placement and visibility (INV-3) and ignores the
	// client, so a client pageId can't widen it. Otherwise the caller chooses who's speaking
	// (asPageId) and, when speaking as themselves, where it lives (pageId). Either way the
	// person must still be allowed to post there.
	const parent = await parentOf(userId, data);
	let placement: ContentPlacement;
	try {
		placement = parent?.fromEvent
			? { pageId: parent.pageId, asPageId: null, showOnAuthorProfile: false }
			: await resolveContentPlacement(userId, parent
				? { parent }
				: { asPageId: data.asPageId, pageId: data.pageId, showOnAuthorProfile: data.showOnAuthorProfile });
	} catch (err) {
		if (err instanceof PlacementForbiddenError) throw new PostForbiddenError(err.message);
		if (err instanceof PlacementError) throw new PostInputError(err.message);
		throw err;
	}

	const contentVisibility = parent?.contentVisibility ?? (await profileSettings(profilePostedOn({ userId, pageId: placement.pageId }))).contentVisibility;

	const post = await prisma.post.create({
		data: {
			userId,
			pageId: placement.pageId,
			asPageId: placement.asPageId,
			showOnAuthorProfile: placement.showOnAuthorProfile,
			eventId: data.eventId || null,
			parentPostId: data.parentPostId || null,
			title: data.title?.trim() || null,
			content: data.content?.trim() || "",
			tags,
			topics: data.topics || [],
			contentVisibility,
			// Event updates are born published. Everything else starts as a draft
			// (schema default) and is published via updatePost.
			...(data.eventId ? { status: "PUBLISHED" as const } : data.isDraft ? { status: "DRAFT" as const } : {}),
		},
		select: postWithUserFields,
	});

	return post as PostItem;
}

const editablePostSelect = {
	id: true, userId: true, pageId: true, asPageId: true, showOnAuthorProfile: true,
	parentPostId: true, eventId: true, status: true, contentVisibility: true, pinnedAt: true,
	title: true, content: true, tags: true, topics: true,
	parentPost: { select: { status: true } }, event: { select: { status: true } },
} as const;

/** The post a save may change, or null when this viewer can't open it. */
export async function getEditablePost(id: string, viewer: ViewerContext): Promise<ContentItem<PostText> | null> {
	const row = await prisma.post.findFirst({ where: whereVisibleTo(viewer, { id }), select: editablePostSelect });
	// A tombstone is never edited, only deleted (`removePost`, by the event's hosts).
	if (!row || row.userId === null) return null;
	return {
		id: row.id,
		kind: "post",
		userId: row.userId,
		pageId: row.pageId,
		asPageId: row.asPageId,
		showOnAuthorProfile: row.showOnAuthorProfile,
		isUpdateOrReply: row.parentPostId !== null || row.eventId !== null,
		status: row.status,
		parentStatus: row.parentPost?.status ?? row.event?.status ?? null,
		contentVisibility: row.contentVisibility,
		pinnedAt: row.pinnedAt,
		text: { title: row.title, content: row.content, tags: row.tags, topics: row.topics },
	};
}

/**
 * Update a post as the viewer. Not viewable → not found. The shared save writes only what changed.
 */
export async function updatePost(viewer: ViewerContext & { userId: string }, id: string, input: unknown): Promise<void> {
	const current = await getEditablePost(id, viewer);
	if (!current) throw new PostInputError("Post not found", "not_found");
	const { change, text } = parseContentChange<PostText>("post", input);
	const next = await decideContentChange(viewer.userId, current, change, text);
	await saveContentChange(current, next, viewer.userId);
}

/** Delete a post as the viewer: not viewable → not_found, then moderation rights (author or page manager). */
export async function removePost(viewer: ViewerContext & { userId: string }, id: string): Promise<void> {
	const existing = await requireViewablePost(id, viewer);
	if (!existing) throw new PostInputError("Post not found", "not_found");
	if (!(await canModerateContent(viewer.userId, contentAuthority(existing)))) {
		throw new PostForbiddenError("You can only delete your own posts");
	}
	await deletePost(id);
}

/**
 * Delete a post and clean up its attached images.
 *
 * ImageAttachment is polymorphic (no real FK to Post), so nothing cascades — without this
 * the post's attachments, Image rows, and storage blobs would all be orphaned. Callers
 * must authorize the delete first (`removePost` does).
 */
export async function deletePost(postId: string): Promise<void> {
	await deleteAllAttachmentsForTarget("POST", postId);
	await prisma.post.delete({
		where: { id: postId },
	});
}
