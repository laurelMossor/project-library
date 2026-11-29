// ⚠️ SERVER-ONLY: Visibility enforcement layer
//
// One source of truth for the model. Two INDEPENDENT sibling concerns:
//   profileVisibility  PUBLIC | PRIVATE            — who can find/enter a profile
//   contentVisibility  LISTED | UNLISTED | PRIVATE — where a post/event surfaces
// Post/Event carry a derived `visibility` (ContentVisibility) inherited from the owner's
// contentVisibility; it is never client-set. Enforcement is content-authoritative: content
// gates read the content's own visibility, so the profile's privacy does not re-gate
// already-created content at runtime (leaving room for a future per-item override).
//
//   Relationship primitives   isFollower / isFollowingPage / isMember / canViewByOwnerEdge
//   Profile view gate         canViewProfile(kind, entity, viewer)   (+ resolveProfileAccess)
//   Profile list gates        canViewFollowList(access) / canViewMemberList(viewer, pageId)
//   Content view gate         canViewEvent / canViewPost
//   Route guard               requireViewableProfile(kind, id, viewer)
//   Global list filters       profileListWhere / eventListWhere / postListWhere
//   Own-collection filter     collectionVisibilityWhere(kind, id, viewer)
//   Inheritance / cascade     resolveParentVisibility / syncDescendantVisibility
//
// Do NOT scatter visibility checks into individual route handlers — add them here.

import { cache } from "react";
import { ContentVisibility, ProfileVisibility } from "@prisma/client";
import { prisma } from "./prisma";
import { getSessionContext, type SessionContext } from "./session";
import { canManagePage, canPostAsPage, getActingRole, getManagedPageIds, getMemberPageIds } from "./permission";
import { followerColumns } from "./follow-edge";
import { descendantPostsWhere } from "./content-tree";

type ProfileKind = "USER" | "PAGE";

// Content that appears in global feeds / collections. Single source so the list filters
// below can't drift from each other.
export const FEED_VISIBILITY: ContentVisibility[] = [ContentVisibility.LISTED];
export const PROFILE_COLLECTION_VISIBILITY: ContentVisibility[] = [
  ContentVisibility.LISTED,
  ContentVisibility.UNLISTED,
];

// ---------------------------------------------------------------------------
// Viewer context — built once per request, cheap
// ---------------------------------------------------------------------------

export type ViewerContext = {
  /** The signed-in person. Editing authority stays theirs; what they see does not. */
  userId: string | null;
  /**
   * The page they are acting as, already checked (admin or editor). Null means the personal
   * profile. Required so a viewer built without it fails to compile.
   */
  actingPageId: string | null;
  /**
   * Pages whose private content this profile sees because it holds a role there.
   * Personal: every page the person belongs to. Acting as a page: that page only.
   */
  memberPageIds: string[];
};

const ANONYMOUS: ViewerContext = { userId: null, actingPageId: null, memberPageIds: [] };

/**
 * The viewer for exactly this page, or null when this person may not act as it (admin or editor).
 * Unlike `viewerFor`, this never falls back to the person — a write that asked to speak as a page
 * must refuse rather than go out under the person's name.
 */
export const actingViewer = cache(async (userId: string, pageId: string): Promise<ViewerContext | null> =>
  (await getActingRole(userId, pageId)) ? { userId, actingPageId: pageId, memberPageIds: [pageId] } : null);

/**
 * The one viewer. `pageId` is kept only when this person may act as that page (admin or editor);
 * otherwise the viewer is the person, with all of their roles. A page sees its own content because
 * it is the only entry in `memberPageIds`.
 */
export const viewerFor = cache(async (userId: string | null, pageId: string | null): Promise<ViewerContext> => {
  if (!userId) return ANONYMOUS;
  return (pageId && (await actingViewer(userId, pageId)))
    || { userId, actingPageId: null, memberPageIds: await getMemberPageIds(userId) };
});

/** The profile this viewer is: the page they're acting as, or the person. */
export function profileRef(viewer: ViewerContext): { type: "USER" | "PAGE"; id: string } | null {
  if (!viewer.userId) return null;
  return viewer.actingPageId ? { type: "PAGE", id: viewer.actingPageId } : { type: "USER", id: viewer.userId };
}

/** Is `ref` the profile this viewer is on? Your personal profile is not yours while acting as a page. */
export function isViewerProfile(viewer: ViewerContext, ref: { type: "USER" | "PAGE"; id: string }): boolean {
  const own = profileRef(viewer);
  return own !== null && own.type === ref.type && own.id === ref.id;
}

/**
 * May this viewer manage the page from the profile they're on? As themselves (their role decides),
 * or while acting as that page. Acting as another page, no — switch first. For the manage controls.
 */
export async function canManageFromProfile(viewer: ViewerContext, pageId: string): Promise<boolean> {
  if (!viewer.userId) return false;
  if (viewer.actingPageId && viewer.actingPageId !== pageId) return false;
  return canManagePage(viewer.userId, pageId);
}

/** Build the viewer context for the current request. Call once at the top of a route handler. */
export const getViewerContext = cache(async (): Promise<ViewerContext> => {
  const session = await getSessionContext();
  if (!session) return ANONYMOUS;
  return viewerFor(session.userId, session.activePageId);
});

/** Viewer for a Server Action, which already holds the session. */
export async function viewerContextFor(ctx: SessionContext): Promise<ViewerContext & { userId: string }> {
  const viewer = await viewerFor(ctx.userId, ctx.activePageId);
  return viewer as ViewerContext & { userId: string };
}

// ---------------------------------------------------------------------------
// Relationship primitives — the single source of truth for "who is related"
// ---------------------------------------------------------------------------

/** The follow-edge columns for the profile this viewer is on. Null when anonymous. */
function viewerFollowerColumns(viewer: ViewerContext): ReturnType<typeof followerColumns> | null {
  const profile = profileRef(viewer);
  return profile ? followerColumns(profile) : null;
}

/** Does this viewer's profile follow user `userId`? */
export async function isFollower(viewer: ViewerContext, userId: string): Promise<boolean> {
  const follower = viewerFollowerColumns(viewer);
  if (!follower) return false;
  const follow = await prisma.follow.findFirst({
    where: { ...follower, followingUserId: userId },
    select: { id: true },
  });
  return follow !== null;
}

/** Does this viewer's profile follow page `pageId`? */
export async function isFollowingPage(viewer: ViewerContext, pageId: string): Promise<boolean> {
  const follower = viewerFollowerColumns(viewer);
  if (!follower) return false;
  const follow = await prisma.follow.findFirst({
    where: { ...follower, followingPageId: pageId },
    select: { id: true },
  });
  return follow !== null;
}

/** Does the viewer hold any Permission row (member/editor/admin) on `pageId`? */
export function isMember(viewer: ViewerContext, pageId: string): boolean {
  return viewer.memberPageIds.includes(pageId);
}

/**
 * May the viewer see PRIVATE content owned by `ownerUserId` (and optionally hosted by
 * `pageId`)? Page-hosted: a member or follower of the page — the author gets no shortcut, so an
 * author removed from a private page loses sight of their posts there. Personal: the owner on
 * their own profile, or a follower. Single source for the post/event edge check so the two
 * gates can't drift.
 */
async function canViewByOwnerEdge(
  ownerUserId: string,
  pageId: string | null,
  viewer: ViewerContext,
): Promise<boolean> {
  if (!viewer.userId) return false;
  if (pageId) {
    if (isMember(viewer, pageId)) return true;
    return isFollowingPage(viewer, pageId);
  }
  if (isViewerProfile(viewer, { type: "USER", id: ownerUserId })) return true;
  return isFollower(viewer, ownerUserId);
}

// ---------------------------------------------------------------------------
// Detail mode — single-entity gates.
// ---------------------------------------------------------------------------

/** Can the viewer see this profile (user or page)? PUBLIC always; PRIVATE needs owner/edge. */
export async function canViewProfile(
  kind: ProfileKind,
  entity: { id: string; profileVisibility: ProfileVisibility },
  viewer: ViewerContext,
): Promise<boolean> {
  if (entity.profileVisibility !== ProfileVisibility.PRIVATE) return true;
  if (!viewer.userId) return false;
  if (kind === "USER") {
    if (isViewerProfile(viewer, { type: "USER", id: entity.id })) return true;
    return isFollower(viewer, entity.id);
  }
  // PAGE — a role on it (this profile's), or a follow edge from this profile
  if (isMember(viewer, entity.id)) return true;
  return isFollowingPage(viewer, entity.id);
}

/** Thin wrapper — see canViewProfile. */
export function canViewUser(
  user: { id: string; profileVisibility: ProfileVisibility },
  viewer: ViewerContext,
): Promise<boolean> {
  return canViewProfile("USER", user, viewer);
}

/** Thin wrapper — see canViewProfile. */
export function canViewPage(
  page: { id: string; profileVisibility: ProfileVisibility },
  viewer: ViewerContext,
): Promise<boolean> {
  return canViewProfile("PAGE", page, viewer);
}

/**
 * Two-state profile access for the SSR dispatcher (the caller has already resolved existence).
 *
 *   FULL   → viewer may see the whole profile (PUBLIC, owner, or edge)
 *   LOCKED → profile is PRIVATE and the viewer lacks an edge → render an identity-only stub with a
 *            request affordance (NOT content). Applies to anonymous viewers too, since PRIVATE
 *            profiles are discoverable in search — the stub reveals nothing beyond what search shows.
 *
 * There is no HIDDEN state: a PUBLIC profile is always FULL, so the only non-FULL case is a PRIVATE
 * profile without an edge (→ LOCKED). Existence-deny is the caller's job (it 404s a missing entity
 * before calling this).
 */
export type ProfileAccess = "FULL" | "LOCKED";

export async function resolveProfileAccess(
  kind: ProfileKind,
  entity: { id: string; profileVisibility: ProfileVisibility },
  viewer: ViewerContext,
): Promise<ProfileAccess> {
  if (await canViewProfile(kind, entity, viewer)) return "FULL";
  return "LOCKED";
}

/**
 * May the viewer open a profile's Followers / Following list? Anyone who sees the FULL profile.
 * A LOCKED stub shows identity only, so it shows no lists either. Counts follow the same rule: they
 * ride on the FULL render only.
 */
export function canViewFollowList(access: ProfileAccess): boolean {
  return access === "FULL";
}

/**
 * May the viewer open a page's member list? Members only (any role). The member COUNT is public on
 * a FULL page profile; the people behind it are not.
 */
export function canViewMemberList(viewer: ViewerContext, pageId: string): boolean {
  return isMember(viewer, pageId);
}

/** Check if the viewer can see an Event entity (reads the event's derived visibility). */
export async function canViewEvent(
  event: { id: string; userId: string; pageId: string | null; contentVisibility: ContentVisibility },
  viewer: ViewerContext,
): Promise<boolean> {
  if (event.contentVisibility !== ContentVisibility.PRIVATE) return true;
  return canViewByOwnerEdge(event.userId, event.pageId, viewer);
}

/** Check if the viewer can see a Post entity (reads the post's derived visibility). */
export async function canViewPost(
  post: {
    id: string;
    userId: string;
    pageId: string | null;
    eventId: string | null;
    contentVisibility: ContentVisibility;
  },
  viewer: ViewerContext,
): Promise<boolean> {
  if (post.contentVisibility !== ContentVisibility.PRIVATE) return true;
  if (!viewer.userId) return false;
  // Event-attached posts inherit the event's owner/page edge.
  if (post.eventId) {
    const event = await prisma.event.findUnique({
      where: { id: post.eventId },
      select: { userId: true, pageId: true },
    });
    if (!event) return false;
    return canViewByOwnerEdge(event.userId, event.pageId, viewer);
  }
  return canViewByOwnerEdge(post.userId, post.pageId, viewer);
}

/**
 * Fetch a profile by id and gate it in one step. Returns `{ id, profileVisibility }` when
 * viewable, or `null` when missing OR not viewable (both → 404, so the route never leaks
 * existence). De-dups the fetch+gate+notFound boilerplate across the profile/relationship routes.
 */
export async function requireViewableProfile(
  kind: ProfileKind,
  id: string,
  viewer: ViewerContext,
): Promise<{ id: string; profileVisibility: ProfileVisibility } | null> {
  const entity =
    kind === "USER"
      ? await prisma.user.findUnique({ where: { id }, select: { id: true, profileVisibility: true } })
      : await prisma.page.findUnique({ where: { id }, select: { id: true, profileVisibility: true } });
  if (!entity) return null;
  if (!(await canViewProfile(kind, entity, viewer))) return null;
  return entity;
}

/**
 * May the profile this viewer is on edit what `pageId` speaks? Acting as that page: yes
 * (`viewerFor` already checked the role, and it is the only place that sets `actingPageId`).
 * Acting as a different page: no, with no role lookup. On the personal profile: an admin or
 * editor of the page (`canPostAsPage`). The one owner of the page-voice half of the draft rule:
 * opening a draft (isContentOwner) and listing drafts (draftsOnPageWhere) both go through it.
 */
export async function canEditPageVoice(viewer: ViewerContext, pageId: string): Promise<boolean> {
  if (!viewer.userId) return false;
  if (viewer.actingPageId) return viewer.actingPageId === pageId;
  return canPostAsPage(viewer.userId, pageId);
}

/**
 * May the profile this viewer is on edit this content — and so see it while it is a DRAFT?
 * Spoken as a page: canEditPageVoice. In the author's own voice: the author, on their personal
 * profile. So a page editor does not see a member's draft posted to the page, and a member does not
 * see a page-voiced draft. `asPageId` must be loaded — without it, only the author matches.
 */
export async function isContentOwner(
  viewer: ViewerContext,
  content: { userId: string; asPageId?: string | null },
): Promise<boolean> {
  if (!viewer.userId) return false;
  if (content.asPageId) return canEditPageVoice(viewer, content.asPageId);
  return !viewer.actingPageId && viewer.userId === content.userId;
}

/**
 * Page-collection draft filter: the drafts on `pageId` this profile could open (isContentOwner), and
 * no others. Published rows always stay. A draft spoken as the page only when `mayEditPageVoice`
 * (the caller's canEditPageVoice for this page). A draft in the viewer's own voice only on their
 * personal profile. Another member's unpublished post stays out of the payload.
 */
export function draftsOnPageWhere(pageId: string, viewer: ViewerContext | undefined, mayEditPageVoice: boolean): object {
  return {
    OR: [
      { status: "PUBLISHED" },
      ...(mayEditPageVoice ? [{ asPageId: pageId }] : []),
      ...(viewer?.userId && !viewer.actingPageId ? [{ userId: viewer.userId, asPageId: null }] : []),
    ],
  };
}

type ViewableEvent = {
  id: string;
  userId: string;
  pageId: string | null;
  asPageId: string | null;
  showOnAuthorProfile: boolean;
  status: "DRAFT" | "PUBLISHED";
  contentVisibility: ContentVisibility;
};

/**
 * Fetch an Event by id and gate it in one step: DRAFT events are visible only to their owner
 * (author or page manager), and non-owners must pass the content visibility gate. Returns the
 * event when viewable, or `null` when missing OR not viewable (both → 404, so the route can't
 * be used as an existence oracle). De-dups the fetch+gate boilerplate across the event routes.
 */
export async function requireViewableEvent(
  id: string,
  viewer: ViewerContext,
): Promise<ViewableEvent | null> {
  const event = await fetchViewableEvent(id);
  if (!event) return null;
  return (await isEventViewable(event, viewer)) ? event : null;
}

const fetchViewableEvent = (id: string): Promise<ViewableEvent | null> =>
  prisma.event.findUnique({
    where: { id },
    select: { id: true, userId: true, pageId: true, asPageId: true, showOnAuthorProfile: true, status: true, contentVisibility: true },
  });

/**
 * The detail gate for an already-fetched event: a DRAFT only to its owner, then the content gate.
 * For a page that already holds a richer row; otherwise use `requireViewableEvent`.
 */
export async function isEventViewable(
  event: Pick<ViewableEvent, "id" | "userId" | "pageId" | "asPageId" | "status" | "contentVisibility">,
  viewer: ViewerContext,
): Promise<boolean> {
  if (event.status === "DRAFT" && !(await isContentOwner(viewer, event))) return false;
  return canViewEvent(event, viewer);
}

type ViewablePost = {
  id: string;
  userId: string;
  pageId: string | null;
  asPageId: string | null;
  showOnAuthorProfile: boolean;
  eventId: string | null;
  parentPostId: string | null;
  status: "DRAFT" | "PUBLISHED";
  contentVisibility: ContentVisibility;
};

/**
 * Fetch a Post by id and gate it in one step (mirror of requireViewableEvent): DRAFT posts are
 * visible only to their owner; non-owners must pass the content gate. Returns the post or `null`
 * (missing OR not viewable → 404).
 */
export async function requireViewablePost(
  id: string,
  viewer: ViewerContext,
): Promise<ViewablePost | null> {
  const post = await fetchViewablePost(id);
  if (!post) return null;
  return (await isPostViewable(post, viewer)) ? post : null;
}

const fetchViewablePost = (id: string): Promise<ViewablePost | null> =>
  prisma.post.findUnique({
    where: { id },
    select: { id: true, userId: true, pageId: true, asPageId: true, showOnAuthorProfile: true, eventId: true, parentPostId: true, status: true, contentVisibility: true },
  });

/**
 * The detail gate for an already-fetched post: a DRAFT only to its owner, then the content gate.
 * For a page that already holds a richer row; otherwise use `requireViewablePost`.
 */
export async function isPostViewable(
  post: Pick<ViewablePost, "id" | "userId" | "pageId" | "asPageId" | "eventId" | "status" | "contentVisibility">,
  viewer: ViewerContext,
): Promise<boolean> {
  if (post.status === "DRAFT" && !(await isContentOwner(viewer, post))) return false;
  return canViewPost(post, viewer);
}

/** The key `filterUsersWhoCanView` returns: one person seen as one profile (null = personal). */
export function viewerKey(userId: string, contextPageId: string | null): string {
  return `${userId}:${contextPageId ?? ""}`;
}

/**
 * Which recipients may see this post/event, each checked as the profile the notice was sent to
 * (`contextPageId`, or their personal profile when null), through the same detail gate as
 * requireViewablePost/Event (draft + content visibility). The object is read once, then checked
 * per viewer. A recipient who'd 404 on the object must not be told it exists. Returns `viewerKey`s,
 * so a personal bell and a page bell for one person are decided separately.
 */
export async function filterUsersWhoCanView(
  object: { type: "POST" | "EVENT"; id: string },
  recipients: { userId: string; contextPageId: string | null }[],
): Promise<Set<string>> {
  const unique = [...new Map(recipients.map((r) => [viewerKey(r.userId, r.contextPageId), r])).values()];
  if (unique.length === 0) return new Set();
  const [post, event] = await Promise.all([
    object.type === "POST" ? fetchViewablePost(object.id) : null,
    object.type === "EVENT" ? fetchViewableEvent(object.id) : null,
  ]);
  if (!post && !event) return new Set();
  const checks = await Promise.all(
    unique.map(async (r) => {
      const viewer = await viewerFor(r.userId, r.contextPageId);
      const viewable = post ? await isPostViewable(post, viewer) : await isEventViewable(event!, viewer);
      return viewable ? viewerKey(r.userId, r.contextPageId) : null;
    }),
  );
  return new Set(checks.filter((id): id is string => id !== null));
}

/**
 * The profiles this person can speak as (themselves, and each page they can act as) that can see
 * this post/event. Null is the personal profile. A voice picker greys out the rest, so picking a
 * voice never switches you onto a 404.
 */
export async function voicesThatCanView(
  userId: string,
  object: { type: "POST" | "EVENT"; id: string },
): Promise<(string | null)[]> {
  const voices: (string | null)[] = [null, ...(await getManagedPageIds(userId))];
  const viewable = await filterUsersWhoCanView(object, voices.map((pageId) => ({ userId, contextPageId: pageId })));
  return voices.filter((pageId) => viewable.has(viewerKey(userId, pageId)));
}

// ---------------------------------------------------------------------------
// Global list mode — feeds, search.
// ---------------------------------------------------------------------------

/**
 * Prisma where fragment for profile (user/page) list/search queries.
 * Both PUBLIC and PRIVATE profiles are discoverable — PRIVATE renders as an identity-only
 * stub (see the search field trim + LOCKED stub), so there is no visibility restriction here.
 */
export function profileListWhere(_kind: ProfileKind, _viewer: ViewerContext) {
  return {};
}

/**
 * Prisma where fragment for profiles we PUSH in front of someone (the Find people suggestions).
 * Search above lets a PRIVATE profile be found by name; suggesting is different — nobody who chose
 * PRIVATE agreed to be recommended to strangers. So suggestions are PUBLIC profiles only.
 */
export function profileSuggestionWhere(_kind: ProfileKind) {
  return { profileVisibility: ProfileVisibility.PUBLIC };
}

/**
 * Prisma where fragment for Event list queries.
 * Explore and other global feeds are LISTED only, for every viewer.
 * A viewer's own UNLISTED/PRIVATE content stays on their profile collection.
 */
export function eventListWhere() {
  return { contentVisibility: { in: FEED_VISIBILITY } };
}

/**
 * Prisma where fragment for Post list queries (combined with status filter by caller).
 * Explore and other global feeds are LISTED only, for every viewer.
 * A viewer's own UNLISTED/PRIVATE content stays on their profile collection.
 */
export function postListWhere() {
  return { contentVisibility: { in: FEED_VISIBILITY } };
}

// ---------------------------------------------------------------------------
// Own-collection mode — a single entity's own profile/page collection.
// Anyone who reached the entity sees its LISTED + UNLISTED content.
// PRIVATE content is also visible to the owner, to an approved follower of a user,
// and to an approved follower or member of a page. On a page, followers and members
// see the same private content. The difference is that a member can post to the page
// and a follower cannot.
// ---------------------------------------------------------------------------

/** Approved followers and members both see a page's private content. Posting to the page is members only. */
async function maySeePrivateOf(
  kind: ProfileKind,
  id: string,
  viewer?: ViewerContext,
): Promise<boolean> {
  if (!viewer?.userId) return false;
  if (kind === "USER") {
    return isViewerProfile(viewer, { type: "USER", id }) || isFollower(viewer, id);
  }
  return isMember(viewer, id) || isFollowingPage(viewer, id);
}

/**
 * Prisma visibility fragment for an entity's OWN collection query.
 * `{}` (no restriction) when the viewer may see PRIVATE; otherwise LISTED + UNLISTED.
 */
export async function collectionVisibilityWhere(
  kind: ProfileKind,
  id: string,
  viewer?: ViewerContext,
): Promise<object> {
  if (await maySeePrivateOf(kind, id, viewer)) return {};
  return { contentVisibility: { in: PROFILE_COLLECTION_VISIBILITY } };
}

/**
 * Where-clause for a to-page post that also lists on its author's profile.
 * The post is never wider here than on its page: a public page with non-PRIVATE
 * content, or a page this viewer's profile belongs to or follows.
 */
export async function authorProfilePlacementWhere(viewer?: ViewerContext): Promise<object> {
  const follower = viewer ? viewerFollowerColumns(viewer) : null;
  const followed = follower
    ? await prisma.follow.findMany({
        where: { ...follower, followingPageId: { not: null } },
        select: { followingPageId: true },
      })
    : [];
  const accessible = [
    ...new Set([
      ...(viewer?.memberPageIds ?? []),
      ...followed.map((row) => row.followingPageId).filter((id): id is string => !!id),
    ]),
  ];
  return {
    asPageId: null,
    showOnAuthorProfile: true,
    OR: [
      {
        contentVisibility: { not: ContentVisibility.PRIVATE },
        page: {
          profileVisibility: ProfileVisibility.PUBLIC,
          contentVisibility: { not: ContentVisibility.PRIVATE },
        },
      },
      ...(accessible.length > 0 ? [{ pageId: { in: accessible } }] : []),
    ],
  };
}

// ---------------------------------------------------------------------------
// Inheritance — the content visibility a newly-created child adopts from its parent.
// ---------------------------------------------------------------------------

/**
 * Resolve the content visibility a new post/event should inherit from its parent:
 * page → event → parentPost → user → LISTED. The first matching parent wins, so an update
 * to a PRIVATE parent post is born PRIVATE even when its author's profile default is LISTED
 * (finding 5). Never widens: it copies the parent's stored value verbatim.
 */
export async function resolveParentVisibility(
  userId: string,
  pageId?: string | null,
  eventId?: string | null,
  parentPostId?: string | null,
): Promise<ContentVisibility> {
  if (pageId) {
    const page = await prisma.page.findUnique({ where: { id: pageId }, select: { contentVisibility: true } });
    return page?.contentVisibility ?? ContentVisibility.LISTED;
  }
  if (eventId) {
    const event = await prisma.event.findUnique({ where: { id: eventId }, select: { contentVisibility: true } });
    return event?.contentVisibility ?? ContentVisibility.LISTED;
  }
  if (parentPostId) {
    const parent = await prisma.post.findUnique({ where: { id: parentPostId }, select: { contentVisibility: true } });
    return parent?.contentVisibility ?? ContentVisibility.LISTED;
  }
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { contentVisibility: true } });
  return user?.contentVisibility ?? ContentVisibility.LISTED;
}

// ---------------------------------------------------------------------------
// Cascade — keep descendant Post/Event visibility in step with a parent change.
// Call inside the same transaction as the parent update. Pass the already-derived value.
// ---------------------------------------------------------------------------

/**
 * Sync descendant visibility when a parent User/Page/Event changes content visibility.
 * Covers child posts AND child events (and posts attached to those events).
 * Pass `tx` when inside a Prisma transaction; otherwise uses the global client.
 */
export async function syncDescendantVisibility(
  parentType: "USER" | "PAGE" | "EVENT" | "POST",
  parentId: string,
  newVisibility: ContentVisibility,
  tx?: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
): Promise<void> {
  const client = (tx ?? prisma) as typeof prisma;
  const data = { contentVisibility: newVisibility };
  // The posts under events or a post come from descendantPostsWhere, the one definition the
  // placement cascade (copyPlacementToDescendants) shares.
  const syncPosts = async (parent: Parameters<typeof descendantPostsWhere>[0]) => {
    for (const where of descendantPostsWhere(parent)) await client.post.updateMany({ where, data });
  };

  switch (parentType) {
    case "PAGE": {
      // Direct page posts (and their replies — a reply shares its parent's pageId, INV-3).
      await client.post.updateMany({ where: { pageId: parentId }, data });
      const events = await client.event.findMany({
        where: { pageId: parentId },
        select: { id: true },
      });
      await client.event.updateMany({ where: { pageId: parentId }, data });
      await syncPosts({ type: "EVENT", ids: events.map((e) => e.id) });
      break;
    }
    case "USER": {
      // Only standalone content (no page/event context). parentPostId:null keeps this from
      // grabbing replies to page/event posts, which the PAGE/EVENT branches own.
      await client.post.updateMany({
        where: { userId: parentId, pageId: null, eventId: null, parentPostId: null },
        data,
      });
      // Replies to the user's own standalone posts (a reply carries pageId null, so the clause
      // above would otherwise sweep in replies to page/event posts too — hence the parentPost filter).
      await client.post.updateMany({
        where: { parentPost: { userId: parentId, pageId: null, eventId: null } },
        data,
      });
      const events = await client.event.findMany({
        where: { userId: parentId, pageId: null },
        select: { id: true },
      });
      await client.event.updateMany({ where: { userId: parentId, pageId: null }, data });
      await syncPosts({ type: "EVENT", ids: events.map((e) => e.id) });
      break;
    }
    case "EVENT":
      await syncPosts({ type: "EVENT", ids: [parentId] });
      break;
    case "POST":
      await syncPosts({ type: "POST", id: parentId });
      break;
  }
}
