"use client";

import { createContext, useContext, useState, useEffect, useRef, ReactNode } from "react";
import { useSession } from "next-auth/react";
import { CardEntity, CardUser, CardPage, CardPageWithRole } from "@/lib/types/card";
import { API_ME_PAGE, API_ME_PAGES } from "@/lib/const/routes";
import { useAction } from "@/lib/hooks/useAction";
import { setActivePageAction } from "@/lib/actions/session";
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
	 * Switch active profile. Pass null for personal identity, a pageId for a page.
	 * Runs `setActivePageAction`, which rewrites the session cookie and refreshes server data.
	 */
	switchProfile: (pageId: string | null) => Promise<boolean>;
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
	// A client refetch can drop `user.id` while the server render still has this user. Keep the
	// server identity in that case so the nav tag doesn't blank. A real logout re-renders with
	// no initial user, and the effect below clears.
	const clientUserId = session?.user?.id ?? null;
	const sessionPageId = clientUserId ? (session?.user?.activePageId ?? null) : null;
	// Set while a switch hasn't been confirmed by the layout yet, so the nav doesn't snap back.
	const pendingPageId = useRef<string | null>(null);
	const serverPageId = initialActivePage?.id ?? null;
	// The layout only sends a page the person may still act as. A session page it didn't send
	// (the role is gone) is not the active profile.
	const activePageId = sessionPageId && (sessionPageId === serverPageId || sessionPageId === pendingPageId.current)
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
	const { run, pending: loading, error: actionError } = useAction(setActivePageAction);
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

	const switchProfile = async (pageId: string | null) => {
		setSyncError(null);

		// The action rewrites the session cookie on the server and refreshes, so the nav and every
		// viewer-dependent server page re-render as the new identity.
		const result = await run({ pageId });
		if (!result.ok) return false;
		pendingPageId.current = pageId;

		try {
			// Re-read the session so the client's `useSession` sees the new activePageId.
			await updateSession();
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
			return true;
		} catch {
			setSyncError("Failed to switch profile");
			return false;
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
