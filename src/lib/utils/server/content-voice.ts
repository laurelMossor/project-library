// ⚠️ SERVER-ONLY: changing who speaks a draft post or event.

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
	// Who may speak as the page is checked twice already: the action's `actingViewer`, then the
	// save's placement (`resolveContentPlacement`). A draft already in that voice is a no-op.
	// Yourself: voice only. editIt on the new Posting as refuses anyone who didn't start the draft.
	const data = pageId ? { asPageId: pageId } : { asPageId: null };
	if (content.kind === "post") await updatePost(viewer, content.id, data);
	else await updateEvent(viewer, content.id, data);
}
