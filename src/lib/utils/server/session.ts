// ⚠️ SERVER-ONLY: Session utility functions
import { cache } from "react";
import { auth } from "@/lib/auth";
import { prisma } from "./prisma";
import { canPostAsPage, getActingRole } from "./permission";
import { readActingPageId } from "./acting-profile";
import { publicUserEmbedFields } from "./user";
import { publicPageEmbedFields } from "./fields";
import type { CardUser, CardPageWithRole } from "@/lib/types/card";

export type SessionContext = {
  userId: string;
  activePageId: string | null;
};

export type ActingIdentity = {
  /** The signed-in user, always resolved when authenticated. */
  currentUser: CardUser | null;
  /** The page the user is acting as, with their role, or null for personal identity. */
  activePage: CardPageWithRole | null;
};

/**
 * Resolve the acting identity (personal user + active page, if any) for the nav.
 *
 * This is the server-side source of truth the root layout hands to
 * `ActiveProfileProvider` as props, so `router.refresh()` re-syncs the nav after a
 * profile/avatar edit — replacing the old client fetch-cache that never invalidated.
 *
 * Uses the lean *embed* selectors (no email/bio/elements): CardUser/CardPage are all
 * the nav needs, and it keeps sensitive profile data off the RSC→client prop boundary.
 * The page id comes from the acting-profile cookie, already checked in getSessionContext.
 * Cached per request: the layout and the page both ask, and read the database once.
 */
export const getActingIdentity = cache(async (): Promise<ActingIdentity> => {
  const ctx = await getSessionContext();
  if (!ctx) return { currentUser: null, activePage: null };

  const [currentUser, activePage] = await Promise.all([
    prisma.user.findUnique({ where: { id: ctx.userId }, select: publicUserEmbedFields }),
    resolveActivePage(ctx.userId, ctx.activePageId),
  ]);

  return { currentUser, activePage };
});

/** Fetch the active page, with the caller's role, only if they may still act as it. */
async function resolveActivePage(userId: string, activePageId: string | null): Promise<CardPageWithRole | null> {
  if (!activePageId) return null;
  const role = await getActingRole(userId, activePageId);
  if (!role) return null;
  const page = await prisma.page.findUnique({ where: { id: activePageId }, select: publicPageEmbedFields });
  if (!page) return null;
  return { ...page, role };
}

/** Get the current authenticated user's ID from session */
export async function getSessionUserId(): Promise<string | null> {
  const session = await auth();
  return session?.user?.id ?? null;
}

/**
 * Get full session context. The NextAuth `session` callback already verifies the
 * user still exists AND that the token epoch is current (rejecting stale sessions
 * after a password reset, re-seed, or deletion), so a session with a `user.id`
 * here is trustworthy — no extra DB round-trip needed for the user.
 *
 * The acting page is our own cookie, not the token. A value for a page this user
 * can't act as reads as their own profile.
 */
export const getSessionContext = cache(async (): Promise<SessionContext | null> => {
  const session = await auth();
  if (!session?.user?.id) return null;

  const claimed = await readActingPageId(session.user.id);
  const activePageId = claimed && (await getActingRole(session.user.id, claimed)) ? claimed : null;

  return { userId: session.user.id, activePageId };
});

/** Check if the current session can edit a user profile */
export type ProfileEditCheck = {
  canEdit: boolean;
  reason?: "not_authenticated" | "not_owner";
};

export async function canEditUserProfile(userId: string): Promise<ProfileEditCheck> {
  const ctx = await getSessionContext();
  if (!ctx) return { canEdit: false, reason: "not_authenticated" };
  if (ctx.userId !== userId) return { canEdit: false, reason: "not_owner" };
  return { canEdit: true };
}

/** Check if the current session can edit a page profile */
export async function canEditPageProfile(pageId: string): Promise<ProfileEditCheck> {
  const ctx = await getSessionContext();
  if (!ctx) return { canEdit: false, reason: "not_authenticated" };
  // "Edit the page" is the act-as-page tier (ADMIN/EDITOR), not ADMIN-only management.
  const canEdit = await canPostAsPage(ctx.userId, pageId);
  if (!canEdit) return { canEdit: false, reason: "not_owner" };
  return { canEdit: true };
}
