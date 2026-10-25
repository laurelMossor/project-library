// ⚠️ SERVER-ONLY: changing who speaks a draft post or event.

import { DomainError } from "./domain-error";
import { canPostAsPage } from "./permission";
import { updatePost } from "./post";
import { updateEvent } from "./event";
import type { ViewerContext } from "./visibility";

/**
 * Re-place a draft in a new voice: a page (it moves onto that page) or yourself (back on your own
 * profile). You speak as the profile you're on, so the caller switches to this voice right after
 * (`switchProfile`). The voice is checked here first with the same rule the session switch enforces
 * (`canPostAsPage`, in the `jwt` callback), so the switch can't then be refused and leave a draft in
 * a voice you can't be. This runs as the current profile, which can see the draft; placement changes
 * only while it is a draft (updatePost / updateEvent enforce that).
 */
export async function changeContentVoice(
	viewer: ViewerContext & { userId: string },
	content: { kind: "post" | "event"; id: string },
	pageId: string | null,
): Promise<void> {
	if (pageId !== null && !(await canPostAsPage(viewer.userId, pageId))) {
		throw new DomainError("You cannot act as this page", "forbidden");
	}
	const data = pageId ? { asPageId: pageId } : { asPageId: null, pageId: null, showOnAuthorProfile: false };
	if (content.kind === "post") await updatePost(viewer, content.id, data);
	else await updateEvent(viewer, content.id, data);
}
