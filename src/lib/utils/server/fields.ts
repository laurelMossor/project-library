// ⚠️ SERVER-ONLY: Reusable field selection objects for Prisma queries
import { Prisma } from "@prisma/client";
import { publicUserEmbedFields } from "./user";

/**
 * Attribution-only fields for embedding a page on OTHER content (a post's/event's
 * hosting page). Excludes a page's bio/interests/location/visibility so a non-public
 * page's details don't ride along on content. Mirrors publicUserEmbedFields and is
 * covered by the same embed-selector test guard.
 */
export const publicPageEmbedFields = {
  id: true,
  name: true,
  handle: true,
  avatarImageId: true,
  avatarImage: { select: { url: true } },
} as const;

export const imageFields = {
  id: true,
  url: true,
  path: true,
  altText: true,
  caption: true,
  uploadedByUserId: true,
  createdAt: true,
} as const;

export const imageAttachmentFields = {
  id: true,
  imageId: true,
  type: true,
  targetId: true,
  sortOrder: true,
  createdAt: true,
} as const;

export const imagesRelationFields = {
  select: imageFields,
} as const;

/** Standard fields for Event with user and page info */
export const eventBaseFields = {
  id: true,
  userId: true,
  pageId: true,
  asPageId: true,
  showOnAuthorProfile: true,
  title: true,
  content: true,
  eventDateTime: true,
  eventEndDateTime: true,
  eventTimezone: true,
  location: true,
  latitude: true,
  longitude: true,
  status: true,
  contentVisibility: true,
  pinnedAt: true,
  cancelledAt: true,
  capacity: true,
  tags: true,
  topics: true,
  createdAt: true,
  updatedAt: true,
} as const;

export const eventWithUserFields = {
  ...eventBaseFields,
  user: {
    select: publicUserEmbedFields,
  },
  page: {
    select: publicPageEmbedFields,
  },
} as const;

/**
 * Event fields for collection views, with the most recent update. The update and comment counts
 * are read apart, for the cards shown only (`collectionCounts`): Prisma's `_count` here counted
 * across the whole posts table on every read.
 */
export const eventCollectionFields = {
  ...eventWithUserFields,
  updates: {
    where: { status: "PUBLISHED" as const },
    take: 1,
    orderBy: { createdAt: "desc" as const },
    select: {
      id: true,
      title: true,
      content: true,
      createdAt: true,
    },
  },
};

// ========================
// Prisma-derived types (schema as source of truth)
// ========================

/** Event shape as returned by eventWithUserFields query (without images/type - those are added separately) */
export type EventFromQuery = Prisma.EventGetPayload<{ select: typeof eventWithUserFields }>;

/** A row from an eventCollectionFields query, before `toCollectionEvents` maps it to a card. */
export type EventCollectionRow = Prisma.EventGetPayload<{ select: typeof eventCollectionFields }>;

/** Standard fields for Post with user and page info */
/** The columns a viewability check needs. The detail gate selects these and nothing wider. */
export const postAccessFields = {
  id: true,
  userId: true,
  pageId: true,
  asPageId: true,
  showOnAuthorProfile: true,
  eventId: true,
  parentPostId: true,
  status: true,
  contentVisibility: true,
} as const;

/** What `eventOpenState` (event-time.ts) reads: published, cancelled, over. */
export const eventLifecycleFields = {
  status: true,
  cancelledAt: true,
  eventDateTime: true,
  eventEndDateTime: true,
} as const;

export const eventAccessFields = {
  id: true,
  userId: true,
  pageId: true,
  asPageId: true,
  showOnAuthorProfile: true,
  contentVisibility: true,
  ...eventLifecycleFields,
} as const;

/** What event emails (`eventEmailFor` in event-news.ts) read off an event. */
export const eventEmailSelect = {
  id: true,
  title: true,
  content: true,
  eventTimezone: true,
  location: true,
  ...eventLifecycleFields,
} as const;

/** An RSVP as `RsvpItem`: its plus-ones and the member it belongs to. */
export const rsvpItemInclude = {
  guests: true,
  user: { select: publicUserEmbedFields },
} as const;

/** An invite that still counts: not removed by a host. The one copy of "live" for event invites. */
export const LIVE_EVENT_INVITE = { cancelledAt: null } as const satisfies Prisma.EventInviteWhereInput;

export const postBaseFields = {
  id: true,
  userId: true,
  pageId: true,
  asPageId: true,
  showOnAuthorProfile: true,
  eventId: true,
  parentPostId: true,
  title: true,
  content: true,
  status: true,
  contentVisibility: true,
  pinnedAt: true,
  tags: true,
  topics: true,
  createdAt: true,
  updatedAt: true,
  /** Set on a tombstoned event update: its author deleted their account (userId is null). */
  deletedAs: true,
} as const;

export const postWithUserFields = {
  ...postBaseFields,
  user: {
    select: publicUserEmbedFields,
  },
  page: {
    select: publicPageEmbedFields,
  },
  event: {
    select: {
      id: true,
      title: true,
    },
  },
  parentPost: {
    select: {
      id: true,
      title: true,
    },
  },
} as const;

/** Post fields for collection views, with the most recent update. Counts as for `eventCollectionFields`. */
export const postCollectionFields = {
  ...postWithUserFields,
  updates: {
    where: { status: "PUBLISHED" as const },
    take: 1,
    orderBy: { createdAt: "desc" as const },
    select: {
      id: true,
      title: true,
      content: true,
      createdAt: true,
    },
  },
};

/** A row from a postCollectionFields query, before `toCollectionPosts` maps it to a card. */
export type PostCollectionRow = Prisma.PostGetPayload<{ select: typeof postCollectionFields }>;

/** Post shape as returned by postWithUserFields query */
export type PostFromQuery = Prisma.PostGetPayload<{ select: typeof postWithUserFields }>;

/**
 * Comment with attribution embeds. `author` is always the human; `asPage` is set when the
 * comment was made "as" a page. Both use the attribution-only selectors so a private
 * profile/page's details never ride along on a comment (VISIBILITY_RULES §8).
 */
export const commentWithAuthorFields = {
  id: true,
  authorId: true,
  asPageId: true,
  postId: true,
  eventId: true,
  content: true,
  deletedAs: true,
  createdAt: true,
  updatedAt: true,
  author: {
    select: publicUserEmbedFields,
  },
  asPage: {
    select: publicPageEmbedFields,
  },
} as const;

/** Comment shape as returned by commentWithAuthorFields query */
export type CommentFromQuery = Prisma.CommentGetPayload<{ select: typeof commentWithAuthorFields }>;
