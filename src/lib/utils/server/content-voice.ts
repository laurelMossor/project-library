// ⚠️ SERVER-ONLY: changing who speaks a draft post or event.

import { DomainError } from "./domain-error";
import { canPostAsPage } from "./permission";
import { updatePost } from "./post";
import { updateEvent } from "./event";
import type { ViewerContext } from "./visibility";

/**
 * Re-place a draft in a new voice. Speaking as a page moves it onto that page (the database
 * requires the home and the voice to match). Speaking as yourself keeps the draft where it
 * is: the home is the audience, and only the person who started the draft may take that voice.
 * Placement changes only while it is a draft (updatePost / updateEvent enforce that).
 */
export async function changeContentVoice(
	viewer: ViewerContext & { userId: string },
	content: { kind: "post" | "event"; id: string },
	pageId: string | null,
): Promise<void> {
	if (pageId !== null && !(await canPostAsPage(viewer.userId, pageId))) {
		throw new DomainError("You cannot act as this page", "forbidden");
	}
	// Yourself: voice only. editIt on the new Posting as refuses anyone who didn't start the draft.
	const data = pageId ? { asPageId: pageId } : { asPageId: null };
	if (content.kind === "post") await updatePost(viewer, content.id, data);
	else await updateEvent(viewer, content.id, data);
}
