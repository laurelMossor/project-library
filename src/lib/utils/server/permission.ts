// ⚠️ SERVER-ONLY: Permission utility functions
//
// The single owner of permission semantics. No route or component should query
// `prisma.permission` directly or compare `PermissionRole` inline — route every
// authorization decision through a helper here. The role *vocabulary* (value sets,
// predicates) lives in `@/lib/const/roles`; the *decisions* live in this file.
//
// Two capability tiers on a Page — NOT interchangeable:
//   ADMIN         → management: members, roles, privacy, destructive/config  → canManagePage
//   ADMIN/EDITOR  → act as the page: author content, message, comment         → canPostAsPage
//                   (canActAsEntity = that same tier, plus "be the user" for a User entity)
//
// An event has hosts, not page roles: a HOST row on the EVENT resource (isEventHost). Page
// roles never apply to an event, and HOST never applies to a page (DB CHECK
// permissions_host_only_on_events). Every check on an event builds its authority with
// eventAuthority, so the host clause can't be left out.
import { cache } from "react";
import { prisma } from "./prisma";
import { PermissionRole, ResourceType, type Page, type Prisma, type User } from "@prisma/client";
import { ACTING_ROLES, isActingRole } from "@/lib/const/roles";
import { DomainError } from "./domain-error";

/** Check if a user has a specific permission on a resource */
export async function hasPermission(
  userId: string,
  resourceId: string,
  resourceType: ResourceType,
  roles: PermissionRole[]
): Promise<boolean> {
  const permission = await prisma.permission.findFirst({
    where: { userId, resourceId, resourceType, role: { in: roles } },
  });
  return permission !== null;
}

/** Check if user can post as a page (ADMIN or EDITOR) */
export async function canPostAsPage(userId: string, pageId: string): Promise<boolean> {
  return hasPermission(userId, pageId, ResourceType.PAGE, [...ACTING_ROLES]);
}

/**
 * The caller's role on a page when they may act as it (ADMIN or EDITOR).
 * One permission read. Null for a member, or when they have no row.
 */
export const getActingRole = cache(async (userId: string, pageId: string): Promise<PermissionRole | null> => {
  const role = await getUserPermission(userId, pageId, ResourceType.PAGE);
  return role && isActingRole(role) ? role : null;
});

export type ContentAuthority = {
  /** The author. Null only on a tombstoned event update (its author deleted their account). */
  userId: string | null;
  asPageId?: string | null;
  pageId?: string | null;
  /** The event itself, or the event an update belongs to. */
  eventId?: string | null;
  /**
   * True for an update on an event. Its hosts may delete it, but only its author edits its words
   * (§5.5). Required, so every check goes through `contentAuthority` or `eventAuthority`.
   */
  isEventUpdate: boolean;
};

/** Build the authority a permission check needs for a post (an update carries its `eventId`). */
export function contentAuthority(row: {
  userId: string | null;
  asPageId?: string | null;
  pageId?: string | null;
  eventId?: string | null;
}): ContentAuthority {
  return {
    userId: row.userId,
    asPageId: row.asPageId ?? null,
    pageId: row.pageId ?? null,
    eventId: row.eventId ?? null,
    isEventUpdate: row.eventId != null,
  };
}

/** An event's authority: the event row, with its own id as `eventId` so its hosts count. */
export function eventAuthority(event: {
  id: string;
  userId: string;
  asPageId?: string | null;
  pageId?: string | null;
}): ContentAuthority {
  return { ...contentAuthority({ ...event, eventId: event.id }), isEventUpdate: false };
}

/** Does this person host the event? Hosting is its own permission, not a page role. */
export async function isEventHost(userId: string, eventId: string): Promise<boolean> {
  return hasPermission(userId, eventId, ResourceType.EVENT, [PermissionRole.HOST]);
}

/** May this user change Posting as / Post to — today's edit rule without the hosts clause. */
export async function canPlaceContent(userId: string, content: ContentAuthority): Promise<boolean> {
  if (content.asPageId) return canPostAsPage(userId, content.asPageId);
  return content.userId === userId;
}

/**
 * May this user edit the content's words?
 * A host of an event passes for the event itself, never for an update on it: only an update's
 * author edits it (§5.5). Page-spoken content (`asPageId` set) requires a current ADMIN/EDITOR of
 * that page. Personal posts stay with the author. A page editor cannot edit a member's post.
 */
export async function canEditContent(userId: string, content: ContentAuthority): Promise<boolean> {
  if (content.eventId && !content.isEventUpdate && await isEventHost(userId, content.eventId)) return true;
  return canPlaceContent(userId, content);
}

/**
 * May this user delete the content or its comments? Editors; the event's hosts, for an update on
 * it (tombstones included); and a manager of the page the content lives on — so a page can remove
 * a member's post without being able to rewrite it.
 */
export async function canModerateContent(userId: string, content: ContentAuthority): Promise<boolean> {
  if (await canEditContent(userId, content)) return true;
  if (content.isEventUpdate && content.eventId && await isEventHost(userId, content.eventId)) return true;
  if (content.pageId) return canPostAsPage(userId, content.pageId);
  return false;
}

/** Check if user can manage a page (ADMIN only — page config / destructive actions). */
export async function canManagePage(userId: string, pageId: string): Promise<boolean> {
  return hasPermission(userId, pageId, ResourceType.PAGE, [PermissionRole.ADMIN]);
}

/** `canManagePage` as a guard for server utils behind Server Actions: refuses with a `forbidden` DomainError. */
export async function assertCanManagePage(userId: string, pageId: string): Promise<void> {
  if (!(await canManagePage(userId, pageId))) {
    throw new DomainError("You do not have permission to manage this page", "forbidden");
  }
}

/** True for a role that the self-service join/leave flow may set or clear (no role yet, or plain MEMBER). */
export function isSelfServiceRole(role: PermissionRole | null): boolean {
  return role === null || role === PermissionRole.MEMBER;
}

/**
 * The role that manages each kind of resource: a page's admins, an event's hosts. The
 * "admin" helpers below (count, last-admin guard, successor) read this, so one copy serves both.
 */
const MANAGING_ROLE = {
  PAGE: PermissionRole.ADMIN,
  EVENT: PermissionRole.HOST,
} as const satisfies Record<ResourceType, PermissionRole>;

/** Count the managing rows on a resource (page ADMINs, event HOSTs). Pass `tx` to read inside the caller's transaction. */
export async function getAdminCount(
  resourceId: string,
  tx: PermissionDb = prisma,
  resourceType: ResourceType = ResourceType.PAGE,
): Promise<number> {
  return tx.permission.count({
    where: { resourceId, resourceType, role: MANAGING_ROLE[resourceType] },
  });
}

/** An event's hosts, longest-standing first. Pass `tx` to read inside the caller's transaction. */
export async function getEventHostUserIds(eventId: string, tx: PermissionDb = prisma): Promise<string[]> {
  const rows = await tx.permission.findMany({
    where: { resourceId: eventId, resourceType: ResourceType.EVENT, role: MANAGING_ROLE[ResourceType.EVENT] },
    orderBy: { createdAt: "asc" },
    select: { userId: true },
  });
  return rows.map((row) => row.userId);
}

/**
 * Would removing OR demoting `targetUserId` leave the resource with nobody managing it?
 * Single source of truth for the last-admin guard — used by member remove,
 * admin remove, role-change (demote), self-leave, and event host removal (last host).
 * Returns false when the target doesn't hold the managing role.
 */
export async function wouldRemoveLastAdmin(
  resourceId: string,
  targetUserId: string,
  tx: PermissionDb = prisma,
  resourceType: ResourceType = ResourceType.PAGE,
): Promise<boolean> {
  const targetRole = await getUserPermission(targetUserId, resourceId, resourceType, tx);
  if (targetRole !== MANAGING_ROLE[resourceType]) return false;
  return (await getAdminCount(resourceId, tx, resourceType)) <= 1;
}

/** Event IDs this person hosts (HOST rows). Personal viewer only. */
export async function getHostedEventIds(userId: string): Promise<string[]> {
  const perms = await prisma.permission.findMany({
    where: { userId, resourceType: ResourceType.EVENT, role: PermissionRole.HOST },
    select: { resourceId: true },
  });
  return perms.map((p) => p.resourceId);
}

/** Page IDs the user can manage (ADMIN or EDITOR). */
export async function getManagedPageIds(userId: string): Promise<string[]> {
  const perms = await prisma.permission.findMany({
    where: { userId, resourceType: ResourceType.PAGE, role: { in: [...ACTING_ROLES] } },
    select: { resourceId: true },
  });
  return perms.map((p) => p.resourceId);
}

/**
 * Every page role this person holds (ADMIN/EDITOR/MEMBER — no role filter). One read
 * for both page lists on a viewer: membership (`isMember`) and who may post as the page.
 * MEMBER must be included. Distinct from `getManagedPageIds` (ADMIN/EDITOR only).
 */
export async function getPageRoles(userId: string): Promise<{ pageId: string; role: PermissionRole }[]> {
  const perms = await prisma.permission.findMany({
    where: { userId, resourceType: ResourceType.PAGE },
    select: { resourceId: true, role: true },
  });
  return perms.map((p) => ({ pageId: p.resourceId, role: p.role }));
}

/**
 * The users who may act as each page (ADMIN/EDITOR), for many pages in one query — e.g. fanning a
 * message out to every manager of every page in a conversation. Pages with no managers are absent.
 */
export async function getActingManagerIdsByPage(pageIds: string[]): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (pageIds.length === 0) return map;
  const perms = await prisma.permission.findMany({
    where: { resourceId: { in: pageIds }, resourceType: ResourceType.PAGE, role: { in: [...ACTING_ROLES] } },
    select: { userId: true, resourceId: true },
  });
  for (const p of perms) {
    const list = map.get(p.resourceId) ?? [];
    list.push(p.userId);
    map.set(p.resourceId, list);
  }
  return map;
}

/** Get user's role on a resource */
export async function getUserPermission(
  userId: string,
  resourceId: string,
  resourceType: ResourceType,
  tx: PermissionDb = prisma,
): Promise<PermissionRole | null> {
  const permission = await tx.permission.findUnique({
    where: { userId_resourceId_resourceType: { userId, resourceId, resourceType } },
  });
  return permission?.role ?? null;
}

/** A user's page permission rows (PAGE resources only), oldest first. Shared base for the page fetchers. */
async function getUserPagePermissions(userId: string) {
  return prisma.permission.findMany({
    where: { userId, resourceType: ResourceType.PAGE },
    orderBy: { createdAt: "asc" },
  });
}

/** Get all pages a user has permissions on, with the user's role attached to each. */
export async function getPagesForUser(userId: string) {
  const permissions = await getUserPagePermissions(userId);
  if (permissions.length === 0) return [];

  const pageIds = permissions.map((p) => p.resourceId);
  const pages = await prisma.page.findMany({
    where: { id: { in: pageIds } },
    select: {
      id: true,
      name: true,
      handle: true,
      headline: true,
      bio: true,
      interests: true,
      location: true,
      avatarImageId: true,
      avatarImage: { select: { url: true } },
      createdAt: true,
      updatedAt: true,
      createdByUserId: true,
      addressLine1: true,
      addressLine2: true,
      city: true,
      state: true,
      zip: true,
      category: true,
      tags: true,
      membershipPolicy: true,
      allowMemberPosts: true,
    },
  });

  return pages.map((page) => ({
    ...page,
    role: permissions.find((p) => p.resourceId === page.id)!.role,
  }));
}

/** Get all pages a user has any role on, as { id: permissionId, role, page } membership rows. */
export async function getUserMemberships(userId: string) {
  const permissions = await getUserPagePermissions(userId);
  if (permissions.length === 0) return [];

  const pageIds = permissions.map((p) => p.resourceId);
  const pages = await prisma.page.findMany({
    where: { id: { in: pageIds } },
    select: { id: true, name: true, handle: true, avatarImageId: true, avatarImage: { select: { url: true } } },
  });

  return pages.map((page) => {
    const perm = permissions.find((p) => p.resourceId === page.id)!;
    return { id: perm.id, role: perm.role, page };
  });
}

/** Minimal Prisma client surface needed by the write helpers — the global client or a $transaction tx. */
type PermissionDb = Prisma.TransactionClient | typeof prisma;

/**
 * Serialize admin grants, revokes, and deletion for one resource.
 * Reentrant inside the transaction that already holds it. A hash collision only
 * makes two unrelated resources wait on each other.
 */
export async function lockAdminChanges(
  resourceId: string,
  resourceType: ResourceType,
  tx: PermissionDb = prisma,
) {
  const lockName = resourceType === ResourceType.EVENT ? "event-admins" : "page-admins";
  // $executeRaw, not $queryRaw: the lock function returns `void`, which $queryRaw can't deserialize.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockName}), hashtext(${resourceId}))`;
}

/** Grant a permission. Pass `tx` to run inside an existing transaction. */
export async function grantPermission(
  userId: string,
  resourceId: string,
  resourceType: ResourceType,
  role: PermissionRole,
  tx: PermissionDb = prisma,
) {
  await lockAdminChanges(resourceId, resourceType, tx);
  return tx.permission.upsert({
    where: { userId_resourceId_resourceType: { userId, resourceId, resourceType } },
    update: { role },
    create: { userId, resourceId, resourceType, role },
  });
}

/** Revoke a permission. Pass `tx` to run inside the caller's transaction. */
export async function revokePermission(
  userId: string,
  resourceId: string,
  resourceType: ResourceType,
  tx: PermissionDb = prisma,
) {
  await lockAdminChanges(resourceId, resourceType, tx);
  return tx.permission.deleteMany({
    where: { userId, resourceId, resourceType },
  });
}

/** Get all users with permissions on a resource */
export async function getResourcePermissions(
  resourceId: string,
  resourceType: ResourceType
) {
  return prisma.permission.findMany({
    where: { resourceId, resourceType },
    include: {
      user: {
        select: {
          id: true,
          handle: true,
          displayName: true,
          avatarImageId: true,
          avatarImage: { select: { url: true } },
        },
      },
    },
    orderBy: { createdAt: "asc" },
  });
}

/** How many people hold a role (any role) on a page. Counts granted roles only, not pending invites. */
export function countPageMembers(pageId: string): Promise<number> {
  return prisma.permission.count({ where: { resourceId: pageId, resourceType: ResourceType.PAGE } });
}

/**
 * Unified manage-permission gate.
 *
 * Used by session-scoped manage routes (`/profile`, `/connections`, `/settings`)
 * and any server-side code that needs to verify a user can act on an entity.
 *
 * Rules:
 *   - User entity: caller must BE that user.
 *   - Page entity: caller must have ADMIN or EDITOR on the page.
 *   - Anything else (entity has neither, or both null): refuse.
 *
 * Accepts the partial-include shape from `findEntityByHandle`, which
 * populates exactly one of `user` / `page`.
 */
export async function canActAsEntity(
  userId: string,
  entity: { user?: Pick<User, "id"> | null; page?: Pick<Page, "id"> | null },
): Promise<boolean> {
  if (entity.user) return entity.user.id === userId;
  if (entity.page) {
    return hasPermission(userId, entity.page.id, ResourceType.PAGE, [...ACTING_ROLES]);
  }
  return false;
}

/**
 * Pages this user is the only ADMIN of, plus pages they created that have no admin left.
 * One groupBy finds the single-admin pages; the preview and the deletion both call this
 * so the confirm modal and the delete agree on what goes away.
 */
export async function getSoleAdminPages(userId: string, tx: PermissionDb = prisma) {
  const grouped = await tx.permission.groupBy({
    by: ["resourceId"],
    where: { resourceType: ResourceType.PAGE, role: PermissionRole.ADMIN },
    _max: { userId: true },
    having: { userId: { _count: { equals: 1 } } },
  });
  const soleIds = grouped.filter((g) => g._max.userId === userId).map((g) => g.resourceId);

  const created = await tx.page.findMany({
    where: { createdByUserId: userId, ...(soleIds.length ? { id: { notIn: soleIds } } : {}) },
    select: { id: true },
  });
  let zeroAdminIds: string[] = [];
  if (created.length > 0) {
    const withAdmins = await tx.permission.groupBy({
      by: ["resourceId"],
      where: {
        resourceId: { in: created.map((p) => p.id) },
        resourceType: ResourceType.PAGE,
        role: PermissionRole.ADMIN,
      },
    });
    const adminned = new Set(withAdmins.map((g) => g.resourceId));
    zeroAdminIds = created.filter((p) => !adminned.has(p.id)).map((p) => p.id);
  }

  const ids = [...soleIds, ...zeroAdminIds];
  if (ids.length === 0) return [];
  return tx.page.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true, handle: true },
    orderBy: { name: "asc" },
  });
}

/** Earliest-granted remaining manager (page ADMIN, event HOST) on each resource (Permission.createdAt, which promotion keeps). */
export async function getSuccessorAdminIds(
  resourceIds: string[],
  excludeUserId: string,
  tx: PermissionDb,
  resourceType: ResourceType = ResourceType.PAGE,
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (resourceIds.length === 0) return map;
  const rows = await tx.permission.findMany({
    where: {
      resourceId: { in: resourceIds },
      resourceType,
      role: MANAGING_ROLE[resourceType],
      userId: { not: excludeUserId },
    },
    orderBy: { createdAt: "asc" },
    select: { resourceId: true, userId: true },
  });
  for (const row of rows) {
    if (!map.has(row.resourceId)) map.set(row.resourceId, row.userId);
  }
  return map;
}

/** Permission.resourceId has no FK, so a delete must drop its rows explicitly. */
export async function revokeAllForResource(
  resourceId: string,
  tx: PermissionDb,
  resourceType?: ResourceType,
) {
  await tx.permission.deleteMany({
    where: { resourceId, ...(resourceType ? { resourceType } : {}) },
  });
}
