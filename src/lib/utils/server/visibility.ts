// ⚠️ SERVER-ONLY: Visibility enforcement layer
//
// Profile Visibility (who can see a profile) and a post's or event's visibility (who can open
// it) are different questions. The content question is one query clause, `contentVisibleTo`,
// used to open one item, list a collection, and decide who's notified. Invite-only is the
// first tier where those three answers differ; callers pass the question. Callers use
// `whereVisibleTo` or `collectionOf` so that clause sits beside their own filter.

import { cache } from "react";
import { ContentVisibility, ProfileVisibility, ResourceType, type Prisma } from "@prisma/client";
import { CONTENT_TIERS, TIERS, TIERS_ON_EXPLORE, tiersMovedBy, type Speaker } from "@/lib/const/content-visibility";
import { isActingRole } from "@/lib/const/roles";
import { prisma } from "./prisma";
import { getSessionContext, type SessionContext } from "./session";
import { canManagePage, getActingRole, getHostedEventIds, getManagedPageIds, getPageRoles, getUserPermission } from "./permission";
import { followerColumns } from "./follow-edge";
import { eventAccessFields, postAccessFields } from "./fields";
import { DomainError } from "./domain-error";
import { recognizedGuestRsvpId } from "./rsvp-access";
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
  /** Personal events this person hosts (EVENT ADMIN). Empty while acting as a page. */
  hostedEventIds: string[];
  /**
   * Guest RSVPs this browser holds the signed RSVP cookie for. Only `getViewerContext` sets it,
   * on a signed-out request. Read as `?? []`.
   */
  guestRsvpIds?: string[];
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
 * Build the viewer context for the current request. Call once at the top of a route handler.
 * Signed out, a browser holding an event's signed RSVP cookie is that guest (`guestRsvpIds`).
 * This is the only place the RSVP cookie feeds visibility.
 */
export const getViewerContext = cache(async (): Promise<ViewerContext> => {
  const session = await getSessionContext();
  if (!session) {
    const guestRsvpId = await recognizedGuestRsvpId();
    return guestRsvpId ? { ...UNAUTHED_VIEWER, guestRsvpIds: [guestRsvpId] } : UNAUTHED_VIEWER;
  }
  return viewerFor(session.userId, session.activePageId);
});

/** Viewer for a Server Action, which already holds the session. */
export async function viewerContextFor(ctx: SessionContext): Promise<ViewerContext & { userId: string }> {
  const viewer = await viewerFor(ctx.userId, ctx.activePageId);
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
  content: { userId: string; asPageId?: string | null; eventId?: string | null },
): boolean {
  if (content.eventId && viewer.hostedEventIds.includes(content.eventId)) return true;
  return content.asPageId
    ? viewer.canPostAsPageIds.includes(content.asPageId)
    : viewer.ownUserIds.includes(content.userId);
}

// ---------------------------------------------------------------------------
// The one content rule
// ---------------------------------------------------------------------------

/** The where-fields Post and Event share, so one rule serves both tables. */
type ContentWhere = {
  status?: "DRAFT" | "PUBLISHED";
  contentVisibility?: ContentVisibility | { in: ContentVisibility[] };
  userId?: string | { in: string[] };
  pageId?: string | null | { in: string[] };
  asPageId?: string | null | { in: string[] };
  showOnAuthorProfile?: boolean;
  id?: string | { in: string[] };
  parentPostId?: string | null;
  eventId?: string | null | { in: string[] };
  rsvps?: { some: { userId?: string | null | { in: string[] }; id?: { in: string[] } } };
  invites?: { some: { userId: string } };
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

const CONTENT_FOR_AUDIENCE = {
  EVERYONE: () => ({}),
  FOLLOWERS_AND_MEMBERS: followsOrBelongsToProfilePostedOn,
} satisfies Record<"EVERYONE" | "FOLLOWERS_AND_MEMBERS", (viewer: ViewerContext) => ContentWhere>;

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

/** Opening, listing, and notifying are the same answer on every tier except invite-only. */
export type ContentQuestion = "open" | "list" | "notify";

/** Invite-only listing: whoever can moderate it (hosts, plus posting as/to the page). */
function listableInviteOnly(viewer: ViewerContext, table: ContentTable): ContentWhere | null {
  if (viewer.canPostAsPageIds.length === 0) return null;
  const pages = { in: viewer.canPostAsPageIds };
  const postedOn = { OR: [{ asPageId: pages }, { pageId: pages }] };
  return {
    status: "PUBLISHED",
    contentVisibility: ContentVisibility.INVITE_ONLY,
    ...(table === "event" ? postedOn : { event: postedOn }),
  };
}

/**
 * An RSVP keeps the event (rule 10): a published event this viewer RSVPed to, with any answer,
 * and its updates, open and notify on every tier. Never listed. Members match on their personal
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

/** Invite-only notifying: hosts and anyone invited. People who RSVPed are covered by `rsvpedContent`. */
function notifiableInviteOnly(viewer: ViewerContext, table: ContentTable): ContentWhere | null {
  if (!viewer.userId) return null;
  const eventOr: ContentWhere[] = [
    { invites: { some: { userId: viewer.userId } } },
    ...((viewer.hostedEventIds ?? []).length ? [{ id: { in: viewer.hostedEventIds } }] : []),
  ];
  const eventWhere: ContentWhere = { OR: eventOr };
  return {
    status: "PUBLISHED",
    contentVisibility: ContentVisibility.INVITE_ONLY,
    ...(table === "event" ? eventWhere : { event: eventWhere }),
  };
}

/** THE rule: the posts or events this viewer may open, see in a collection, or be told about. */
function contentVisibleTo(viewer: ViewerContext, table: ContentTable = "post", question: ContentQuestion = "open"): ContentWhere {
  const hosted = hostedContent(viewer, table);
  const tiers = question === "open"
    ? TIERS
    : TIERS.filter((tier) => CONTENT_TIERS[tier].inCollection);
  const extra: ContentWhere[] = [];
  if (hosted) extra.push(hosted);
  if (question === "list") {
    const listed = listableInviteOnly(viewer, table);
    if (listed) extra.push(listed);
  }
  if (question === "notify") {
    const notified = notifiableInviteOnly(viewer, table);
    if (notified) extra.push(notified);
  }
  if (question !== "list") {
    const rsvped = rsvpedContent(viewer, table);
    if (rsvped) extra.push(rsvped);
  }
  return { OR: [
    ...tiers.map((tier): ContentWhere => ({
      status: "PUBLISHED",
      contentVisibility: tier,
      ...CONTENT_FOR_AUDIENCE[CONTENT_TIERS[tier].audience](viewer),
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
  question: ContentQuestion = "open",
) {
  return { AND: [where, contentVisibleTo(viewer, table, question)] };
}

/** What belongs to a profile's collection, before asking who may see it.
 *  A member post shows on its author's profile only where its page could be seen (rule 12). */
const CONTENT_IN_COLLECTION = {
  PAGE: (id: string) => ({ pageId: id }),
  USER: (id: string, viewer: ViewerContext) => ({
    userId: id,
    OR: [
      { pageId: null },
      {
        asPageId: null,
        showOnAuthorProfile: true,
        OR: [
          { page: { profileVisibility: "PUBLIC" as const } },
          followsOrBelongsToProfilePostedOn(viewer),
        ],
      },
    ],
  }),
} satisfies Record<EntityRef["type"], (id: string, viewer: ViewerContext) => ContentWhere>;

export function collectionOf<Where extends object>(
  profile: EntityRef,
  viewer: ViewerContext,
  where: Where,
  table: ContentTable = "post",
) {
  return { AND: [where, CONTENT_IN_COLLECTION[profile.type](profile.id, viewer), contentVisibleTo(viewer, table, "list")] };
}

export const postsOnExplore = () => ({
  status: "PUBLISHED" as const,
  parentPostId: null,
  eventId: null,
  contentVisibility: { in: TIERS_ON_EXPLORE },
});

export const eventsOnExplore = () => ({
  status: "PUBLISHED" as const,
  cancelledAt: null,
  contentVisibility: { in: TIERS_ON_EXPLORE },
});

/** Fetch a post by id and gate it. Missing and not viewable are both null (404). */
export async function requireViewablePost(id: string, viewer: ViewerContext) {
  return prisma.post.findFirst({
    where: whereVisibleTo(viewer, { id }),
    select: postAccessFields,
  });
}

/** Fetch an event by id and gate it. Missing and not viewable are both null (404). */
export async function requireViewableEvent(id: string, viewer: ViewerContext) {
  return prisma.event.findFirst({
    where: whereVisibleTo(viewer, { id }, "event"),
    select: eventAccessFields,
  });
}

/** The key `recipientsWhoCanOpen` returns: one person seen as one profile (null = personal). */
export function viewerKey(userId: string, contextPageId: string | null): string {
  return `${userId}:${contextPageId ?? ""}`;
}

/**
 * Which recipients may open this post or event, each checked as the profile the notice was sent to.
 * Pass the question (`open` / `list` / `notify`). Returns `viewerKey`s.
 */
export async function recipientsWhoCanOpen(
  object: { type: "POST" | "EVENT"; id: string },
  recipients: { userId: string; contextPageId: string | null }[],
  question: ContentQuestion = "open",
): Promise<Set<string>> {
  const unique = [...new Map(recipients.map((r) => [viewerKey(r.userId, r.contextPageId), r])).values()];
  if (unique.length === 0) return new Set();
  const table = object.type === "EVENT" ? "event" : "post";
  const checks = await Promise.all(unique.map(async (recipient) => {
    const viewer = await viewerFor(recipient.userId, recipient.contextPageId);
    const row = object.type === "EVENT"
      ? await prisma.event.findFirst({ where: whereVisibleTo(viewer, { id: object.id }, table, question), select: { id: true } })
      : await prisma.post.findFirst({ where: whereVisibleTo(viewer, { id: object.id }, table, question), select: { id: true } });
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
  const viewable = await recipientsWhoCanOpen(object, voices.map((pageId) => ({ userId, contextPageId: pageId })));
  return voices.filter((pageId) => viewable.has(viewerKey(userId, pageId)));
}

// ---------------------------------------------------------------------------
// Profile lists. Content feeds use postsOnExplore / eventsOnExplore.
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
// ---------------------------------------------------------------------------

export type PostedOnProfile = { type: "USER" | "PAGE"; name: string; contentSetting: ContentVisibility };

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
 * A setting change and every save that decides a tier from that setting take this first,
 * so a save never writes a tier checked against a setting that has since changed.
 * The read comes after the lock, so it sees the latest committed setting.
 */
export async function lockContentSetting(
  tx: Prisma.TransactionClient,
  profile: EntityRef,
): Promise<{ profileVisibility: ProfileVisibility; contentVisibility: ContentVisibility }> {
  // $executeRaw, not $queryRaw: the lock function returns `void`, which $queryRaw can't deserialize.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('content-setting'), hashtext(${`${profile.type}:${profile.id}`}))`;
  const select = { profileVisibility: true, contentVisibility: true } as const;
  const row = profile.type === "PAGE"
    ? await tx.page.findUnique({ where: { id: profile.id }, select })
    : await tx.user.findUnique({ where: { id: profile.id }, select });
  if (!row) throw new DomainError("Not found", "not_found");
  return row;
}

/** R4. What moves comes from tiersMovedBy, so the SQL never restates the rule. Hold `lockContentSetting` first. */
export async function applyContentSettingChange(
  profile: EntityRef,
  from: ContentVisibility,
  to: ContentVisibility,
  tx: Prisma.TransactionClient,
) {
  const postedOn = CONTENT_POSTED_ON[profile.type](profile.id);
  const moving = postedOn.map(({ speaker, where }) => ({ ...where, contentVisibility: { in: tiersMovedBy(speaker, from, to) } }));
  const data = { contentVisibility: to };
  await tx.post.updateMany({ where: { OR: moving, parentPostId: null, eventId: null }, data });
  await tx.event.updateMany({ where: { OR: moving }, data });
  const nowOnNewTier = { OR: postedOn.map(({ where }) => where), contentVisibility: to };
  await tx.post.updateMany({
    where: {
      OR: [
        { parentPost: { is: { ...nowOnNewTier, parentPostId: null, eventId: null } } },
        { event: { is: nowOnNewTier } },
        { parentPost: { is: { event: { is: nowOnNewTier } } } },
      ],
    },
    data,
  });
}
