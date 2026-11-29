// ⚠️ SERVER-ONLY: changing who speaks a draft post or event.

import { DomainError } from "./domain-error";
import { canPostAsPage } from "./permission";
import { prisma } from "./prisma";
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
	if (pageId === null) {
		const row = content.kind === "post"
			? await prisma.post.findUnique({ where: { id: content.id }, select: { userId: true } })
			: await prisma.event.findUnique({ where: { id: content.id }, select: { userId: true } });
		if (!row) throw new DomainError("Not found", "not_found");
		if (row.userId !== viewer.userId) {
			throw new DomainError("Only the person who started this draft can post it as themselves.", "forbidden");
		}
	}
	// Yourself: voice only. The stored page stays, and updatePost / updateEvent re-check it.
	const data = pageId ? { asPageId: pageId } : { asPageId: null };
	if (content.kind === "post") await updatePost(viewer, content.id, data);
	else await updateEvent(viewer, content.id, data);
}
