import { NEW_IN_OWN_PROFILE } from "@/lib/const/routes";

export type DraftPlacement = { asPageId: string | null; pageId: string | null };

/** What /posts/new and /events/new send: the collection the draft was started from, if any. */
export type DraftTarget = { to: string | null };

/**
 * Who speaks and where a new draft lives. You speak as the profile you're on (`actingPageId`,
 * already verified — never a client value), so the voice is never chosen here. `to` is the
 * collection the draft was started from: a page id, NEW_IN_OWN_PROFILE, or null.
 * Acting as a page: the draft is that page's, so `to` may only be that page.
 * On your own profile: you speak, personal by default or placed on the page you started from.
 * Null when `to` is somewhere the profile you're on can't post — switch profile first.
 * The server still checks the placement itself (resolveContentPlacement).
 */
export function draftPlacement(to: string | null, actingPageId: string | null): DraftPlacement | null {
	if (actingPageId) {
		return !to || to === actingPageId ? { asPageId: actingPageId, pageId: null } : null;
	}
	if (!to || to === NEW_IN_OWN_PROFILE) return { asPageId: null, pageId: null };
	return { asPageId: null, pageId: to };
}
