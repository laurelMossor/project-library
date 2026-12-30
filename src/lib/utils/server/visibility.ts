// ⚠️ SERVER-ONLY: Visibility enforcement layer
//
// Profile Visibility (who can see a profile) and a post's or event's visibility (who can open
// it) are different questions. The content question is one query clause, `contentVisibleTo`,
// used to view one item (and so decide who's notified) and to show a collection. Each visibility
// answers both the same way; hosts, invitees and people who RSVPed reach an event beside that, and
// are never what lists it. Callers pass the question, and use `whereVisibleTo` or `collectionOf`
// so that clause sits beside their own filter. An event update reaches exactly its event's
// audience (VISIBILITY_RULES §5.5).

import { cache } from "react";
import { ContentVisibility, ProfileVisibility, ResourceType, type Prisma } from "@prisma/client";
import { CONTENT_VISIBILITY, VISIBILITIES, visibilitiesMovedBy, type PostedOnProfile, type Speaker, type VisibilityAudience } from "@/lib/const/content-visibility";
import { isActingRole } from "@/lib/const/roles";
import { prisma } from "./prisma";
import { getSessionContext, type SessionContext } from "./session";
import { canManagePage, getActingRole, getHostedEventIds, getManagedPageIds, getPageRoles, getUserPermission } from "./permission";
import { followerColumns } from "./follow-edge";
import { eventAccessFields, LIVE_EVENT_INVITE, postAccessFields, publicPageEmbedFields } from "./fields";
import { publicUserEmbedFields } from "./user";
import { getUserDisplayName } from "@/lib/types/user";
import { DomainError } from "./domain-error";
import { descendantPostsWhere } from "./content-tree";
import { recognizedGuestRsvpId, recognizedInviteId } from "./rsvp-access";
import type { EntityRef } from "./activity";

type ProfileKind = "USER" | "PAGE";

// ---------------------------------------------------------------------------
// Viewer context — built once per request
// ---------------------------------------------------------------------------

export type ViewerContext = {
  /** The logged-in person (authorship, edit rights). */
  userId: string | null;
  /** The page they're acting as. Null means the personal profile. */
  actingPageId: string | null;
  /** [userId] on their personal profile, otherwise empty. */
  ownUserIds: string[];
  /** Pages this profile belongs to by role. */
  memberPageIds: string[];
  /** Pages whose drafts this profile may edit. */
  canPostAsPageIds: string[];
  /** Events this person hosts (HOST rows). Empty while acting as a page. */
  hostedEventIds: string[];
  /**
   * Guest RSVPs this browser holds the signed RSVP cookie for. Only `getViewerContext` sets it,
   * on a signed-out request. Read as `?? []`.
   */
  guestRsvpIds?: string[];
  /**
   * Event invites this browser holds the signed invite cookie for (the emailed link), signed in or
   * out. Only `withLinkedInvites` sets it. Opens the event while the invite is live. Read as `?? []`.
   */
  linkedInviteIds?: string[];
};

export const UNAUTHED_VIEWER: ViewerContext = {
  userId: null,
  actingPageId: null,
  ownUserIds: [],
  memberPageIds: [],
  canPostAsPageIds: [],
  hostedEventIds: [],
};

type PageRole = { pageId: string; role: string };

/** The person, with every role they hold. The only personal constructor. */
export function personalViewer(
  userId: string,
  pageRoles: readonly PageRole[],
  hostedEventIds: readonly string[] = [],
): ViewerContext {
  return {
    userId,
    actingPageId: null,
    ownUserIds: [userId],
    memberPageIds: pageRoles.map((role) => role.pageId),
    canPostAsPageIds: pageRoles.filter((role) => isActingRole(role.role)).map((role) => role.pageId),
    hostedEventIds: [...hostedEventIds],
  };
}

/** Acting as one page. Own ids are empty; both page lists are that page. */
export function pageViewer(userId: string, pageId: string): ViewerContext {
  return {
    userId,
    actingPageId: pageId,
    ownUserIds: [],
    memberPageIds: [pageId],
    canPostAsPageIds: [pageId],
    hostedEventIds: [],
  };
}

/**
 * The viewer for exactly this page, or null when this person may not act as it (admin or editor).
 * Unlike `viewerFor`, this never falls back to the person — a write that asked to speak as a page
 * must refuse rather than go out under the person's name.
 */
export const actingViewer = cache(async (userId: string, pageId: string): Promise<ViewerContext | null> =>
  (await getActingRole(userId, pageId)) ? pageViewer(userId, pageId) : null);

/**
 * The one viewer. `pageId` is kept only when this person may act as that page (admin or editor);
 * otherwise the viewer is the person, with all of their roles.
 */
export const viewerFor = cache(async (userId: string | null, pageId: string | null): Promise<ViewerContext> => {
  if (!userId) return UNAUTHED_VIEWER;
  return (pageId && (await actingViewer(userId, pageId)))
    || personalViewer(userId, await getPageRoles(userId), await getHostedEventIds(userId));
});

/** The profile this viewer is: the page they're acting as, or the person. */
export function profileRef(viewer: ViewerContext): EntityRef | null {
  if (!viewer.userId) return null;
  return viewer.actingPageId ? { type: "PAGE", id: viewer.actingPageId } : { type: "USER", id: viewer.userId };
}

/** Is `ref` the profile this viewer is on? Your personal profile is not yours while acting as a page. */
export function isViewerProfile(viewer: ViewerContext, ref: EntityRef): boolean {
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

/**
 * Add the event invite this request's signed invite cookie names (`linkedInviteIds`), signed in or
 * out. The one place the invite cookie feeds visibility. `viewerFor` stays cookie-free and cached.
 */
async function withLinkedInvites<V extends ViewerContext>(viewer: V): Promise<V> {
  const inviteId = await recognizedInviteId();
  return inviteId ? { ...viewer, linkedInviteIds: [inviteId] } : viewer;
}

/**
 * Build the viewer context for the current request. Call once at the top of a route handler.
 * Signed out, a browser holding an event's signed RSVP cookie is that guest (`guestRsvpIds`).
 * This is the only place the RSVP cookie feeds visibility. The invite cookie is added either way.
 */
export const getViewerContext = cache(async (): Promise<ViewerContext> => {
  const session = await getSessionContext();
  if (!session) {
    const guestRsvpId = await recognizedGuestRsvpId();
    return withLinkedInvites(guestRsvpId ? { ...UNAUTHED_VIEWER, guestRsvpIds: [guestRsvpId] } : UNAUTHED_VIEWER);
  }
  return withLinkedInvites(await viewerFor(session.userId, session.activePageId));
});

/** Viewer for a Server Action, which already holds the session. Carries the invite cookie too. */
export async function viewerContextFor(ctx: SessionContext): Promise<ViewerContext & { userId: string }> {
  const viewer = await withLinkedInvites(await viewerFor(ctx.userId, ctx.activePageId));
  return viewer as ViewerContext & { userId: string };
}

// ---------------------------------------------------------------------------
// Relationship primitives
// ---------------------------------------------------------------------------

/** Does this viewer's profile follow user `userId`? */
export async function isFollower(viewer: ViewerContext, userId: string): Promise<boolean> {
  const profile = profileRef(viewer);
  if (!profile) return false;
  const follow = await prisma.follow.findFirst({
    where: { ...followerColumns(profile), followingUserId: userId },
    select: { id: true },
  });
  return follow !== null;
}

/** Does this viewer's profile follow page `pageId`? */
export async function isFollowingPage(viewer: ViewerContext, pageId: string): Promise<boolean> {
  const profile = profileRef(viewer);
  if (!profile) return false;
  const follow = await prisma.follow.findFirst({
    where: { ...followerColumns(profile), followingPageId: pageId },
    select: { id: true },
  });
  return follow !== null;
}

/** Does the viewer hold any Permission row (member/editor/admin) on `pageId`? */
export function isMember(viewer: ViewerContext, pageId: string): boolean {
  return viewer.memberPageIds.includes(pageId);
}

// ---------------------------------------------------------------------------
// Profile gate — a different job from a post's visibility. Stays its own check.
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
  if (isMember(viewer, entity.id)) return true;
  return isFollowingPage(viewer, entity.id);
}

/**
 * Two-state profile access for the SSR dispatcher (the caller has already resolved existence).
 * FULL → the whole profile. LOCKED → a private profile without an edge (identity only).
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

/** May the viewer open a profile's Followers / Following list? Anyone who sees the FULL profile. */
export function canViewFollowList(access: ProfileAccess): boolean {
  return access === "FULL";
}

/** May the viewer open a page's member list? Members only (any role). */
export function canViewMemberList(viewer: ViewerContext, pageId: string): boolean {
  return isMember(viewer, pageId);
}

/**
 * May the profile this viewer is on edit this content — and so see it while it is a draft?
 * Spoken as a page: `canPostAsPageIds`. In the author's own voice: `ownUserIds`.
 * States `draftsEditableBy` for one loaded row.
 */
export function isContentOwner(
  viewer: ViewerContext,
  content: { userId: string | null; asPageId?: string | null; eventId?: string | null },
): boolean {
  if (content.eventId && viewer.hostedEventIds.includes(content.eventId)) return true;
  if (content.asPageId) return viewer.canPostAsPageIds.includes(content.asPageId);
  return content.userId !== null && viewer.ownUserIds.includes(content.userId);
}

// ---------------------------------------------------------------------------
// The one content rule
// ---------------------------------------------------------------------------

/** The where-fields Post and Event share, so one rule serves both tables. */
type ContentWhere = {
  status?: "DRAFT" | "PUBLISHED";
  cancelledAt?: null;
  contentVisibility?: ContentVisibility | { in: ContentVisibility[] };
  userId?: string | { in: string[] };
  pageId?: string | null | { in: string[] };
  asPageId?: string | null | { in: string[] };
  showOnAuthorProfile?: boolean;
  id?: string | { in: string[] };
  parentPostId?: string | null;
  eventId?: string | null | { in: string[] };
  rsvps?: { some: { userId?: string | null | { in: string[] }; id?: { in: string[] } } };
  invites?: { some: Prisma.EventInviteWhereInput };
  event?: ContentWhere;
  user?: { followers: { some: Prisma.FollowWhereInput } };
  page?: { followers?: { some: Prisma.FollowWhereInput }; profileVisibility?: ProfileVisibility };
  AND?: ContentWhere[];
  OR?: ContentWhere[];
};

const NO_FOLLOWS: Prisma.FollowWhereInput = { id: { in: [] } };

/** The follows this viewer's profile made. An unauthed viewer made none. */
function followsMadeBy(viewer: ViewerContext): Prisma.FollowWhereInput {
  const profile = profileRef(viewer);
  return profile ? followerColumns(profile) : NO_FOLLOWS;
}

/** Content posted to a profile this viewer belongs to, follows, or is. On a page the author gets no shortcut (rule 12). */
function followsOrBelongsToProfilePostedOn(viewer: ViewerContext): ContentWhere {
  return { OR: [
    { pageId: { in: viewer.memberPageIds } },
    { page: { followers: { some: followsMadeBy(viewer) } } },
    { pageId: null, userId: { in: viewer.ownUserIds } },
    { pageId: null, user: { followers: { some: followsMadeBy(viewer) } } },
  ] };
}

/** Content that lives on, or speaks as, a page this viewer may act as (its admins and editors). */
function managedByViewer(viewer: ViewerContext): ContentWhere {
  const pages = { in: viewer.canPostAsPageIds };
  return { OR: [{ asPageId: pages }, { pageId: pages }] };
}

/** Each visibility's audience, matched on the row that decides it (an update's event: `reachOf`). */
const CONTENT_FOR_AUDIENCE = {
  EVERYONE: () => ({}),
  FOLLOWERS_AND_MEMBERS: followsOrBelongsToProfilePostedOn,
  PAGE_MANAGERS: managedByViewer,
} satisfies Record<VisibilityAudience, (viewer: ViewerContext) => ContentWhere>;

function draftsEditableBy(viewer: ViewerContext): ContentWhere {
  return {
    status: "DRAFT",
    OR: [
      { asPageId: { in: viewer.canPostAsPageIds } },
      { asPageId: null, userId: { in: viewer.ownUserIds } },
    ],
  };
}

type ContentTable = "post" | "event";

/** Hosts open the event (by id) and its updates (by eventId). Event has no eventId column. */
function hostedContent(viewer: ViewerContext, table: ContentTable): ContentWhere | null {
  if ((viewer.hostedEventIds ?? []).length === 0) return null;
  return table === "event"
    ? { id: { in: viewer.hostedEventIds } }
    : { eventId: { in: viewer.hostedEventIds } };
}

/**
 * Two questions, and every visibility answers both the same way: can this viewer view it (detail
 * pages, comments, RSVPs, and which notice recipients keep it), and does it show in a collection
 * for them (Explore, a profile, a page). An RSVP or an invite lets its person view an event, but
 * never shows it in a collection.
 */
export type ContentQuestion = "view" | "collection";

/**
 * An invite lets its person view the event (and its updates), on every visibility, while it is live. Matched by account on the personal profile (`ownUserIds`: invited by
 * profile, or an address claimed for the account), or by the emailed link's cookie
 * (`linkedInviteIds`). Never listed.
 */
/**
 * The live invites that are this viewer's: to their profile, to an address claimed for them, or
 * opened by link in this browser. Null when none can be. The one definition of "invited" (§5.2):
 * the invite check here and the Invited tab on /events both read it.
 */
export function liveInvitesFor(viewer: ViewerContext): Prisma.EventInviteWhereInput | null {
  const linked = viewer.linkedInviteIds ?? [];
  const who: Prisma.EventInviteWhereInput[] = [
    ...(viewer.ownUserIds.length > 0
      ? [{ userId: { in: viewer.ownUserIds } }, { claimedUserId: { in: viewer.ownUserIds } }]
      : []),
    ...(linked.length > 0 ? [{ id: { in: linked } }] : []),
  ];
  return who.length === 0 ? null : { ...LIVE_EVENT_INVITE, OR: who };
}

function invitedContent(viewer: ViewerContext, table: ContentTable): ContentWhere | null {
  const invites = liveInvitesFor(viewer);
  if (!invites) return null;
  const eventWhere: ContentWhere = { invites: { some: invites } };
  return { status: "PUBLISHED", ...(table === "event" ? eventWhere : { event: eventWhere }) };
}

/**
 * A visibility's audience clause, on the row that decides it. An event update reaches exactly its
 * event's audience (§5.5), whoever wrote it, so its audience is matched on the event: a co-host's
 * update, an update after a handoff, and a tombstone all reach the event's followers.
 */
function reachOf(audience: ContentWhere, table: ContentTable, question: ContentQuestion): ContentWhere {
  // A collection holds top-level posts only (`TOP_LEVEL_POST`), so no update's event decides there.
  if (table === "event" || question === "collection" || Object.keys(audience).length === 0) return audience;
  return { OR: [{ eventId: null, ...audience }, { event: audience }] };
}

/**
 * An RSVP keeps the event (rule 10): a published event this viewer RSVPed to, with any answer,
 * and its updates, can be viewed on every visibility. Never listed. Members match on their personal
 * profile only (`ownUserIds`); guests by the signed RSVP cookie (`guestRsvpIds`).
 */
function rsvpedContent(viewer: ViewerContext, table: ContentTable): ContentWhere | null {
  const guestIds = viewer.guestRsvpIds ?? [];
  const rsvp = viewer.ownUserIds.length > 0
    ? { userId: { in: viewer.ownUserIds } }
    : guestIds.length > 0
      ? { id: { in: guestIds }, userId: null }
      : null;
  if (!rsvp) return null;
  const eventWhere: ContentWhere = { rsvps: { some: rsvp } };
  return { status: "PUBLISHED", ...(table === "event" ? eventWhere : { event: eventWhere }) };
}

/** THE rule: the posts or events this viewer may view, or see in a collection. */
function contentVisibleTo(viewer: ViewerContext, table: ContentTable = "post", question: ContentQuestion = "view"): ContentWhere {
  const extra: ContentWhere[] = [];
  const hosted = hostedContent(viewer, table);
  if (hosted) extra.push(hosted);
  if (question === "view") {
    const rsvped = rsvpedContent(viewer, table);
    if (rsvped) extra.push(rsvped);
    const invited = invitedContent(viewer, table);
    if (invited) extra.push(invited);
  }
  return { OR: [
    ...VISIBILITIES.map((visibility): ContentWhere => ({
      status: "PUBLISHED",
      contentVisibility: visibility,
      ...reachOf(CONTENT_FOR_AUDIENCE[CONTENT_VISIBILITY[visibility].audience](viewer), table, question),
    })),
    draftsEditableBy(viewer),
    ...extra,
  ] };
}

/** How callers use the rule: beside their own filter, never spread into it, so its OR can't collide with another. */
export function whereVisibleTo<Where extends object>(
  viewer: ViewerContext,
  where: Where,
  table: ContentTable = "post",
  question: ContentQuestion = "view",
) {
  return { AND: [where, contentVisibleTo(viewer, table, question)] };
}

/** Where a collection is: a person's profile, a page, or Explore. */
export type CollectionPlace = EntityRef | { type: "EXPLORE" };

/**
 * What belongs to a collection, before asking who may see it. A switch, so each case's `place`
 * narrows to the variant it reads.
 * - PAGE: what's posted on it.
 * - USER: a member post shows on its author's profile only where its page could be seen (rule 12).
 * - EXPLORE: published, not cancelled, and for each visibility the audience its `explore` column
 *   names (`CONTENT_FOR_AUDIENCE`, the same clause collections use). A null column is no one.
 */
function belongsTo(place: CollectionPlace, viewer: ViewerContext, table: ContentTable): ContentWhere {
  switch (place.type) {
    case "PAGE":
      return { pageId: place.id };
    case "USER":
      return {
        userId: place.id,
        OR: [
          { pageId: null },
          {
            asPageId: null,
            showOnAuthorProfile: true,
            OR: [
              { page: { profileVisibility: "PUBLIC" } },
              followsOrBelongsToProfilePostedOn(viewer),
            ],
          },
        ],
      };
    case "EXPLORE":
      return {
        status: "PUBLISHED",
        ...(table === "event" ? { cancelledAt: null } : {}),
        OR: VISIBILITIES.flatMap((visibility): ContentWhere[] => {
          const who = CONTENT_VISIBILITY[visibility].explore;
          if (!who) return [];
          const audience: (viewer: ViewerContext) => ContentWhere = CONTENT_FOR_AUDIENCE[who];
          return [{ contentVisibility: visibility, ...reachOf(audience(viewer), table, "collection") }];
        }),
      };
  }
}

/** A collection holds top-level posts only. Post and event updates show inside their parent. */
const TOP_LEVEL_POST: ContentWhere = { parentPostId: null, eventId: null };

/** A collection's rows: the caller's filter, what belongs to the place, and what this viewer may see there. */
export function collectionOf<Where extends object>(
  place: CollectionPlace,
  viewer: ViewerContext,
  where: Where,
  table: ContentTable = "post",
) {
  return {
    AND: [
      where,
      belongsTo(place, viewer, table),
      contentVisibleTo(viewer, table, "collection"),
      ...(table === "post" ? [TOP_LEVEL_POST] : []),
    ],
  };
}

/** Fetch a post by id and gate it. Missing and not viewable are both null (404). */
export async function requireViewablePost(id: string, viewer: ViewerContext) {
  return prisma.post.findFirst({
    where: whereVisibleTo(viewer, { id }),
    select: postAccessFields,
  });
}

/** What a locked event stub may show: its visibility, who it's hosted by, and where it lives. Nothing else. */
export type LockedEventStub = {
  visibility: ContentVisibility;
  /** Who is speaking: the page it's posted as, or the person. */
  hostedBy: { type: "USER" | "PAGE"; id: string; handle: string; name: string };
  /** Where it lives (whose followers a Followers-only event is for), for the follow button. */
  postedOn: { type: "USER" | "PAGE"; handle: string };
};

const LOCKED_STUB_VISIBILITIES = VISIBILITIES.filter((visibility) => CONTENT_VISIBILITY[visibility].lockedStub);

/**
 * The locked stub for an event this viewer can't open (§5.3): a published Followers-only or
 * Invite-only event. Call it only after the gate (`getEventVisibleTo`) said no. Null otherwise
 * (a draft, a missing event, an open visibility), which stays a 404. Selects attribution only, never
 * the title, time, place, description or photos.
 */
export async function getLockedEventStub(id: string): Promise<LockedEventStub | null> {
  const event = await prisma.event.findFirst({
    where: { id, status: "PUBLISHED", contentVisibility: { in: LOCKED_STUB_VISIBILITIES } },
    select: {
      contentVisibility: true,
      pageId: true,
      asPageId: true,
      user: { select: publicUserEmbedFields },
      page: { select: publicPageEmbedFields },
    },
  });
  if (!event) return null;
  const { user, page } = event;
  const asUser = { type: "USER" as const, id: user.id, handle: user.handle, name: getUserDisplayName(user) };
  const asPage = page ? { type: "PAGE" as const, id: page.id, handle: page.handle, name: page.name } : null;
  const hostedBy = event.asPageId && asPage ? asPage : asUser;
  const postedOn = event.pageId && asPage ? asPage : asUser;
  return { visibility: event.contentVisibility, hostedBy, postedOn: { type: postedOn.type, handle: postedOn.handle } };
}

/** Fetch an event by id and gate it. Missing and not viewable are both null (404). */
export async function requireViewableEvent(id: string, viewer: ViewerContext) {
  return prisma.event.findFirst({
    where: whereVisibleTo(viewer, { id }, "event"),
    select: eventAccessFields,
  });
}

/** The key `recipientsWhoCanView` returns: one person seen as one profile (null = personal). */
export function viewerKey(userId: string, contextPageId: string | null): string {
  return `${userId}:${contextPageId ?? ""}`;
}

/**
 * Which recipients can view this post or event, each checked as the profile the notice was sent to.
 * Returns `viewerKey`s.
 */
export async function recipientsWhoCanView(
  object: { type: "POST" | "EVENT"; id: string },
  recipients: { userId: string; contextPageId: string | null }[],
): Promise<Set<string>> {
  const unique = [...new Map(recipients.map((r) => [viewerKey(r.userId, r.contextPageId), r])).values()];
  if (unique.length === 0) return new Set();
  const table = object.type === "EVENT" ? "event" : "post";
  const checks = await Promise.all(unique.map(async (recipient) => {
    const viewer = await viewerFor(recipient.userId, recipient.contextPageId);
    const row = object.type === "EVENT"
      ? await prisma.event.findFirst({ where: whereVisibleTo(viewer, { id: object.id }, table), select: { id: true } })
      : await prisma.post.findFirst({ where: whereVisibleTo(viewer, { id: object.id }, table), select: { id: true } });
    return row ? viewerKey(recipient.userId, recipient.contextPageId) : null;
  }));
  return new Set(checks.filter((id): id is string => id !== null));
}

/**
 * The profiles this person can speak as (themselves, and each page they can act as) that can open
 * this post or event. Null is the personal profile.
 */
export async function voicesThatCanView(
  userId: string,
  object: { type: "POST" | "EVENT"; id: string },
): Promise<(string | null)[]> {
  const voices: (string | null)[] = [null, ...(await getManagedPageIds(userId))];
  const viewable = await recipientsWhoCanView(object, voices.map((pageId) => ({ userId, contextPageId: pageId })));
  return voices.filter((pageId) => viewable.has(viewerKey(userId, pageId)));
}

// ---------------------------------------------------------------------------
// Profile lists. Content collections, Explore included, use collectionOf.
// ---------------------------------------------------------------------------

/** Both PUBLIC and PRIVATE profiles are discoverable. A private one renders as an identity stub. */
export function profileListWhere(_kind: ProfileKind, _viewer: ViewerContext) {
  return {};
}

/** Profiles we push in front of someone. Suggesting is not search: private profiles are left out. */
export function profileSuggestionWhere(_kind: ProfileKind) {
  return { profileVisibility: ProfileVisibility.PUBLIC };
}

// ---------------------------------------------------------------------------
// Where a draft is posted, for the visibility picker. Null when a member post's
// author no longer holds a role there: there is nothing to choose.
// It asks whether the picker shows (the author holds any role on the page). Whether the
// draft may publish there is a different question: `postingRefusal` in content-placement.ts.
// ---------------------------------------------------------------------------

export async function postedOnProfileFor(
  content: { userId: string; pageId: string | null; asPageId: string | null },
  viewer: ViewerContext,
): Promise<PostedOnProfile | null> {
  if (!viewer.userId) return null;
  if (content.pageId && content.asPageId === null) {
    const role = await getUserPermission(content.userId, content.pageId, ResourceType.PAGE);
    if (!role) return null;
  }
  if (content.pageId) {
    const page = await prisma.page.findUnique({ where: { id: content.pageId }, select: { name: true, contentVisibility: true } });
    if (!page) return null;
    return { type: "PAGE", name: page.name, contentSetting: page.contentVisibility };
  }
  const user = await prisma.user.findUnique({
    where: { id: content.userId },
    select: { displayName: true, handle: true, contentVisibility: true },
  });
  if (!user) return null;
  return { type: "USER", name: user.displayName || user.handle, contentSetting: user.contentVisibility };
}

/** Everything posted to a profile, by who it's posted as. */
const CONTENT_POSTED_ON = {
  PAGE: (id: string) => [
    { speaker: "PROFILE_ITSELF" as const, where: { pageId: id, asPageId: id } },
    { speaker: "PERSON_ON_PAGE" as const, where: { pageId: id, asPageId: null } },
  ],
  USER: (id: string) => [{ speaker: "PROFILE_ITSELF" as const, where: { userId: id, pageId: null } }],
} satisfies Record<EntityRef["type"], (id: string) => { speaker: Speaker; where: Record<string, unknown> }[]>;

/**
 * Hold a profile's Content Visibility still until this transaction ends, then read it.
 * A setting change and every save that decides a visibility from that setting take this first,
 * so a save never writes a visibility checked against a setting that has since changed.
 * The read comes after the lock, so it sees the latest committed setting.
 */
export async function lockContentSetting(
  tx: Prisma.TransactionClient,
  profile: EntityRef,
): Promise<{ profileVisibility: ProfileVisibility; contentVisibility: ContentVisibility }> {
  // $executeRaw, not $queryRaw: the lock function returns `void`, which $queryRaw can't deserialize.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('content-setting'), hashtext(${`${profile.type}:${profile.id}`}))`;
  return profileSettings(profile, tx);
}

/** A profile's two visibility settings. Inside a transaction that decides a visibility from them, take `lockContentSetting` instead. */
export async function profileSettings(
  profile: EntityRef,
  db: Prisma.TransactionClient = prisma,
): Promise<{ profileVisibility: ProfileVisibility; contentVisibility: ContentVisibility }> {
  const select = { profileVisibility: true, contentVisibility: true } as const;
  const row = profile.type === "PAGE"
    ? await db.page.findUnique({ where: { id: profile.id }, select })
    : await db.user.findUnique({ where: { id: profile.id }, select });
  if (!row) throw new DomainError("Not found", "not_found");
  return row;
}

/** R4. What moves comes from visibilitiesMovedBy, so the SQL never restates the rule. Hold `lockContentSetting` first. */
export async function applyContentSettingChange(
  profile: EntityRef,
  from: ContentVisibility,
  to: ContentVisibility,
  tx: Prisma.TransactionClient,
) {
  const postedOn = CONTENT_POSTED_ON[profile.type](profile.id);
  const moving = postedOn.map(({ speaker, where }) => ({ ...where, contentVisibility: { in: visibilitiesMovedBy(speaker, from, to) } }));
  const data = { contentVisibility: to };
  await tx.post.updateMany({ where: { OR: moving, parentPostId: null, eventId: null }, data });
  await tx.event.updateMany({ where: { OR: moving }, data });
  const nowOnNewVisibility = { OR: postedOn.map(({ where }) => where), contentVisibility: to };
  await tx.post.updateMany({
    where: {
      OR: [
        ...descendantPostsWhere({ type: "POST", where: { ...nowOnNewVisibility, parentPostId: null, eventId: null } }),
        ...descendantPostsWhere({ type: "EVENT", where: nowOnNewVisibility }),
      ],
    },
    data,
  });
}
