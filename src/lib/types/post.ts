import { PostStatus, ContentVisibility, type DeletedAs } from "@prisma/client";
import { BaseCollectionItem } from "./collection-item";
import { ImageItem } from "./image";

/**
 * Post type - matches Prisma schema v0.4
 * Can be standalone or attached to Page/Event, or an update (parentPostId)
 * Posts are owned by User, optionally posted as a Page
 */
export interface PostItem {
	id: string;
	/** Who wrote it. Null only on a tombstoned event update (`deletedAs` set). */
	userId: string | null;
	/** Set when the author deleted their account: the update shows as "Deleted user", with no text. */
	deletedAs: DeletedAs | null;
	pageId: string | null; // Where it lives. Null = the author's profile.
	asPageId: string | null; // Who is speaking. Null = the author; when set, equals pageId.
	showOnAuthorProfile: boolean;
	eventId: string | null; // Optional - if set, this is a descendant post of an event
	parentPostId: string | null; // Optional - if set, this is an update to another post
	title: string | null; // Optional post title
	content: string; // Post content (required)
	status: PostStatus;
	contentVisibility: ContentVisibility;
	pinnedAt: Date | null; // When set, post is pinned to top of profile/page collection
	tags: string[];
	topics: string[];
	createdAt: Date;
	updatedAt: Date;
	// Relations (optional, loaded when needed)
	user?: { id: string; handle: string; displayName: string | null; firstName: string | null; lastName: string | null; avatarImageId: string | null } | null;
	page?: { id: string; name: string; handle: string; avatarImageId: string | null } | null;
	event?: { id: string; title: string | null } | null;
}

/**
 * Post data for creating a new post
 * Derived from PostItem, excluding auto-generated fields and userId
 * (userId is handled internally by createPost function)
 * pageId and eventId are optional
 */
export type PostCreateInput = {
	pageId?: string | null;
	asPageId?: string | null;
	showOnAuthorProfile?: boolean;
	eventId?: string | null;
	parentPostId?: string | null;
	title?: string | null;
	content: string;
	tags?: string[];
};

/**
 * Post data for updating an existing post
 * Only updatable fields
 */
export type PostUpdateInput = Partial<Pick<PostItem, "title" | "content" | "tags" | "pinnedAt">>;

/** Everything a post edit may change — the input to the update Server Action. */
export type PostUpdateData = {
	title?: string | null;
	content?: string;
	tags?: string[];
	topics?: string[];
	/** The server sets the time. True pins; false unpins. */
	pinned?: boolean;
	/** A draft's visibility, as the form shows it. */
	contentVisibility?: ContentVisibility;
	status?: "DRAFT" | "PUBLISHED";
	pageId?: string | null;
	asPageId?: string | null;
	showOnAuthorProfile?: boolean;
};

/**
 * Type guard to check if post is an event descendant
 */
export function isEventPost(post: PostItem): post is PostItem & { eventId: string } {
	return post.eventId !== null;
}

/**
 * Type guard to check if post is standalone (no parent)
 */
export function isStandalonePost(post: PostItem): boolean {
	return post.pageId === null && post.eventId === null && post.parentPostId === null;
}

/**
 * Post as a collection item - extends BaseCollectionItem for unified rendering
 */
export interface PostCollectionItem extends BaseCollectionItem {
	type: "post";
	eventId: string | null;
	parentPostId: string | null;
	images: ImageItem[];
	event?: { id: string; title: string | null } | null;
}

