"use client";

import { createContext, useCallback, useContext, useState, ReactNode } from "react";
import { useRouter } from "next/navigation";
import { CardEntity, CardUser, CardPage, CardPageWithRole } from "@/lib/types/card";
import { API_ME_PAGES } from "@/lib/const/routes";
import { useAction } from "@/lib/hooks/useAction";
import { isActingRole } from "@/lib/const/roles";
import { switchProfileAction, type SwitchProfileContent } from "@/lib/actions/session";

interface ActiveProfileContextValue {
	/** The resolved entity the user is currently acting as (user or page) */
	activeEntity: CardEntity | null;
	/** Raw active page ID from the server render (null = personal identity) */
	activePageId: string | null;
	/** The user's own identity — always available once loaded */
	currentUser: CardUser | null;
	/** All pages the user can act as (ADMIN/EDITOR only), lazy-loaded */
	pages: CardPageWithRole[];
	/** The caller's role on the active page, or null while acting as themselves. */
	activeRole: string | null;
	/**
	 * Switch active profile. Pass null for personal identity, a pageId for a page.
	 * `content` re-places that draft into the new voice in the same request.
	 */
	switchProfile: (pageId: string | null, options?: { content?: SwitchProfileContent }) => Promise<boolean>;
	/** Explicitly load the pages list. Call this when opening a profile switcher. */
	fetchPages: () => Promise<CardPageWithRole[]>;
	loading: boolean;
	error: string | null;
}

const ActiveProfileCtx = createContext<ActiveProfileContextValue | undefined>(undefined);

interface ActiveProfileProviderProps {
	children: ReactNode;
	/** Server-resolved identity, seeded from the root layout (see getActingIdentity). */
	initialCurrentUser: CardUser | null;
	initialActivePage: (CardPage & { role?: string }) | null;
}

export function ActiveProfileProvider({ children, initialCurrentUser, initialActivePage }: ActiveProfileProviderProps) {
	const router = useRouter();
	// The server render is who you are. There is no client copy to reconcile.
	const currentUser = initialCurrentUser;
	const activePageId = initialActivePage?.id ?? null;
	const activeEntity: CardEntity | null = initialActivePage ?? currentUser;
	const activeRole = initialActivePage?.role ?? null;

	const [pages, setPages] = useState<CardPageWithRole[]>([]);
	const { run, pending, error } = useAction(switchProfileAction);

	async function fetchPages(): Promise<CardPageWithRole[]> {
		try {
			const r = await fetch(API_ME_PAGES);
			if (!r.ok) return [];
			const data: Array<CardPageWithRole & Record<string, unknown>> = await r.json();
			const next = data
				.filter((p) => isActingRole(p.role))
				.map((p) => ({
					id: p.id,
					name: p.name,
					handle: p.handle,
					avatarImageId: p.avatarImageId,
					avatarImage: p.avatarImage as { url: string } | null | undefined,
					role: p.role,
				}));
			setPages(next);
			return next;
		} catch {
			// silently fail — pages list is non-critical
			return [];
		}
	}

	const switchProfile = useCallback(async (pageId: string | null, options?: { content?: SwitchProfileContent }) => {
		const result = await run({ pageId, content: options?.content });
		// A lost response can leave the cookie changed and this screen not. Ask again.
		if (!result.ok && result.error === "server") router.refresh();
		return result.ok;
	}, [run, router]);

	return (
		<ActiveProfileCtx.Provider
			value={{ activeEntity, activePageId, currentUser, pages, activeRole, switchProfile, fetchPages, loading: pending, error }}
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
