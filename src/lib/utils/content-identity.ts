import type { CardPage, CardUser } from "@/lib/types/card";

type IdentityItem = {
	user: CardUser;
	page: CardPage | null;
	/** Who is speaking. Null means the author; when set, the page. */
	asPageId: string | null;
};

/**
 * Who a post or event speaks as, and the page it was posted to (if that's a
 * different fact). Speaking as a page has no "› page" — the page is the voice.
 * Posting to a page as yourself is "Alice › Page".
 */
export function contentIdentity(item: IdentityItem): { voice: CardUser | CardPage; placedIn: CardPage | null } {
	const speakingAsPage = Boolean(item.asPageId && item.page);
	return {
		voice: speakingAsPage ? item.page! : item.user,
		placedIn: speakingAsPage ? null : item.page,
	};
}

/** Who a Message link addresses: the page when it is speaking, otherwise the person. */
export function voiceRef(item: { userId: string; asPageId: string | null }): { id: string; type: "user" | "page" } {
	return item.asPageId ? { id: item.asPageId, type: "page" } : { id: item.userId, type: "user" };
}

/**
 * Who can see a draft. A page-voiced draft is visible to that page's admins and editors; an event
 * draft is also visible to all its hosts (§5.4).
 */
export function draftAudience(kind: "post" | "event", pageName: string | null): string {
	if (kind === "event") {
		return pageName
			? `Draft — hosts and admins and editors of ${pageName} can see this`
			: "Draft — only hosts can see this";
	}
	return pageName
		? `Draft — admins and editors of ${pageName} can see this`
		: "Draft — only you can see this";
}

/** Why a host can't publish a draft that lives on a page they may not post to, and who can (R8). */
export function publishRefusedHint(pageName: string): string {
	return `Only people who can post on ${pageName} can publish this. Ask an admin or editor of ${pageName}.`;
}
