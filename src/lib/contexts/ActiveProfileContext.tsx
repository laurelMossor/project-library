"use client";

import { createContext, useContext, useState, useEffect, ReactNode } from "react";
import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import { CardEntity, CardUser, CardPage, CardPageWithRole } from "@/lib/types/card";
import { API_ME_PAGE, API_ME_PAGES } from "@/lib/const/routes";
import { useActionThunk, type ActionThunk } from "@/lib/hooks/useAction";
import { isActingRole } from "@/lib/const/roles";

interface ActiveProfileContextValue {
	/** The resolved entity the user is currently acting as (user or page) */
	activeEntity: CardEntity | null;
	/** Raw active page ID from session (null = personal identity) */
	activePageId: string | null;
	/** The user's own identity — always available once loaded */
	currentUser: CardUser | null;
	/** All pages the user can act as (ADMIN/EDITOR only), lazy-loaded */
	pages: CardPageWithRole[];
	/** The caller's role on the active page, or null while acting as themselves. */
	activeRole: string | null;
	/**
	 * Switch active profile. Pass null for personal identity, a pageId for a page. The one way the
	 * nav and every voice picker change who you are: you look and speak as the same profile.
	 * The session changes only through NextAuth's `update()` (its `jwt` callback checks the role),
	 * then the page refreshes once, already as the new profile. `before` is a Server Action that must
	 * land first and doesn't refresh — a draft's new author (`setContentVoiceAction`).
	 */
	switchProfile: (pageId: string | null, options?: { before?: ActionThunk }) => Promise<boolean>;
	/** Explicitly load the pages list. Call this when opening a profile switcher. */
	fetchPages: () => Promise<void>;
	loading: boolean;
	error: string | null;
}

const ActiveProfileCtx = createContext<ActiveProfileContextValue | undefined>(undefined);

/**
 * Resolve which entity the nav shows. Personal → the user; acting-as-page → the fresh
 * server page prop when it matches the session's activePageId, otherwise keep whatever
 * was already showing (an optimistic switch that the prop hasn't caught up to) and fall
 * back to personal so the tag never blanks. Shared by the initial state and the re-sync
 * effect so the two can't drift.
 */
function resolveActiveEntity(
	currentUser: CardUser | null,
	activePageId: string | null,
	activePage: (CardPage & { role?: string }) | null,
	prev: CardEntity | null,
): CardEntity | null {
	if (!currentUser) return null;
	if (!activePageId) return currentUser;
	if (activePage && activePage.id === activePageId) return activePage;
	return prev ?? currentUser;
}

interface ActiveProfileProviderProps {
	children: ReactNode;
	/** Server-resolved identity, seeded from the root layout (see getActingIdentity). */
	initialCurrentUser: CardUser | null;
	initialActivePage: (CardPage & { role?: string }) | null;
}

export function ActiveProfileProvider({ children, initialCurrentUser, initialActivePage }: ActiveProfileProviderProps) {
	const { data: session, update: updateSession } = useSession();
	const router = useRouter();
	// A client refetch can drop `user.id` while the server render still has this user. Keep the
	// server identity in that case so the nav tag doesn't blank. A real logout re-renders with
	// no initial user, and the effect below clears.
	const clientUserId = session?.user?.id ?? null;
	const sessionPageId = clientUserId ? (session?.user?.activePageId ?? null) : null;
	const serverPageId = initialActivePage?.id ?? null;
	// A switch the layout hasn't re-rendered for yet, so the nav doesn't snap back. It counts only
	// while the layout still sends what it sent at the switch; once the layout catches up, it decides.
	const [pendingSwitch, setPendingSwitch] = useState<{ pageId: string | null; serverPageIdAtSwitch: string | null } | null>(null);
	// The layout moved on, so the switch is settled. Drop it here (React's "adjust state while
	// rendering" pattern) so a later return to the old value can't revive it.
	if (pendingSwitch && pendingSwitch.serverPageIdAtSwitch !== serverPageId) setPendingSwitch(null);
	const pendingPageId = pendingSwitch && pendingSwitch.serverPageIdAtSwitch === serverPageId ? pendingSwitch.pageId : null;
	// The layout only sends a page the person may still act as. A session page it didn't send
	// (the role is gone) is not the active profile.
	const activePageId = sessionPageId && (sessionPageId === serverPageId || sessionPageId === pendingPageId)
		? sessionPageId
		: null;

	const [currentUser, setCurrentUser] = useState<CardUser | null>(initialCurrentUser);
	// Seed from the server props so the acting-identity tag paints correctly on the first
	// frame instead of blanking until the resolver effect runs. Uses the same resolver the
	// effect does, so seed and re-sync stay in lockstep.
	const [activeEntity, setActiveEntity] = useState<CardEntity | null>(() =>
		resolveActiveEntity(initialCurrentUser, activePageId, initialActivePage, null),
	);
	const [pages, setPages] = useState<CardPageWithRole[]>([]);
	const { run, pending: writing, error: actionError } = useActionThunk();
	const [switching, setSwitching] = useState(false);
	const loading = writing || switching;
	// Failures after the switch itself succeeded (re-reading the session or the page).
	const [syncError, setSyncError] = useState<string | null>(null);
	const error = syncError ?? actionError;

	// Sync currentUser from the server prop. The layout re-runs getActingIdentity on every
	// server render — including router.refresh() after an avatar/profile edit — so a fresh
	// prop is how the nav learns about the change. A missing client user is not a logout
	// while this prop still has one (a refetch can drop the id and a reload brings it back).
	// Keyed on a primitive signature, not the object reference, so it fires exactly when the
	// identity's displayed fields change — never on an incidental re-render.
	const userSig = initialCurrentUser
		? `${initialCurrentUser.id}|${initialCurrentUser.handle}|${initialCurrentUser.displayName ?? ""}|${initialCurrentUser.avatarImageId ?? ""}|${initialCurrentUser.avatarImage?.url ?? ""}`
		: null;
	useEffect(() => {
		if (!session?.user?.id) {
			if (!initialCurrentUser) {
				setCurrentUser(null);
				setPages([]); // drop the lazy-loaded switcher list on logout
			}
			return;
		}
		setCurrentUser(initialCurrentUser);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [session?.user?.id, userSig]);

	// Resolve activeEntity from the synced identity + the server-provided active page.
	// Personal → currentUser. Acting-as-page → the fresh initialActivePage prop. When the
	// page prop hasn't caught up to a just-switched pageId, keep the prior entity (switchProfile
	// sets it optimistically — see below) so a page→page switch shows no personal-flash; when
	// there's nothing to keep (e.g. a stale/forbidden activePageId at load), fall back to
	// personal so the nav tag never blanks.
	const pageSig = initialActivePage
		? `${initialActivePage.id}|${initialActivePage.handle}|${initialActivePage.name}|${initialActivePage.avatarImageId ?? ""}|${initialActivePage.avatarImage?.url ?? ""}|${initialActivePage.role ?? ""}`
		: null;
	useEffect(() => {
		setActiveEntity((prev) => resolveActiveEntity(currentUser, activePageId, initialActivePage, prev));
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [currentUser, activePageId, pageSig]);

	async function fetchPages() {
		try {
			const r = await fetch(API_ME_PAGES);
			if (!r.ok) return;
			const data: Array<CardPageWithRole & Record<string, unknown>> = await r.json();
			// Only ADMIN/EDITOR can act as a page
			setPages(
				data
					.filter((p) => isActingRole(p.role))
			.map((p) => ({
				id: p.id,
				name: p.name,
				handle: p.handle,
				avatarImageId: p.avatarImageId,
				avatarImage: p.avatarImage as { url: string } | null | undefined,
				role: p.role,
			}))
			);
		} catch {
			// silently fail — pages list is non-critical
		}
	}

	const switchProfile = async (pageId: string | null, options?: { before?: ActionThunk }) => {
		setSyncError(null);

		// A write that must land before the switch (a draft's new author). It doesn't refresh: nothing
		// renders until the session is the new profile, so no render ever shows the old one.
		if (options?.before) {
			const result = await run(options.before);
			if (!result.ok) return false;
		}

		setSwitching(true);
		try {
			// The one door that changes the session's profile: NextAuth's update. Its `jwt` callback
			// re-checks the role and keeps the old profile for a page you can't act as.
			const next = await updateSession({ activePageId: pageId });
			if ((next?.user?.activePageId ?? null) !== pageId) {
				setSyncError("You cannot act as this page");
				return false;
			}
			setPendingSwitch({ pageId, serverPageIdAtSwitch: serverPageId });
			if (pageId) {
				// Optimistically set the new active page entity for an instant switch. This also
				// feeds the resolver's keep-prior branch: on the next server render the fresh
				// initialActivePage prop confirms this value. Keep this fetch and that branch in
				// sync — removing this reintroduces a personal-flash on page→page switches.
				const pageRes = await fetch(API_ME_PAGE);
				if (pageRes.ok) {
					const page = await pageRes.json();
					if (page?.id) setActiveEntity(page as CardPageWithRole);
				}
			} else {
				setActiveEntity(currentUser);
			}
			// Re-render every viewer-dependent server page as the new profile. This request carries
			// the new session cookie, so the first render after a switch is already right.
			router.refresh();
			return true;
		} catch {
			setSyncError("Failed to switch profile");
			return false;
		} finally {
			setSwitching(false);
		}
	};

	const activeRole = activePageId && activeEntity && "role" in activeEntity && typeof activeEntity.role === "string"
		? activeEntity.role
		: null;

	return (
		<ActiveProfileCtx.Provider
			value={{ activeEntity, activePageId, currentUser, pages, activeRole, switchProfile, fetchPages, loading, error }}
		>
			{children}
		</ActiveProfileCtx.Provider>
	);
}

export function useActiveProfile() {
	const context = useContext(ActiveProfileCtx);
	if (context === undefined) {
		throw new Error("useActiveProfile must be used within an ActiveProfileProvider");
	}
	return context;
}
