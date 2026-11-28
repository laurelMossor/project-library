"use server";

import { authedAction, requireId } from "@/lib/utils/server/action";
import { DomainError } from "@/lib/utils/server/domain-error";
import { canPostAsPage } from "@/lib/utils/server/permission";
import { changeContentVoice } from "@/lib/utils/server/content-voice";
import { viewerContextFor } from "@/lib/utils/server/visibility";
import { writeActingPage } from "@/lib/utils/server/acting-profile";

export type SwitchProfileContent = { kind: "post" | "event"; id: string };

/**
 * Switch who you're acting as. One request: optionally re-place a draft into that voice,
 * then write the cookie. refresh is off on purpose — writing the cookie is what asks Next
 * to re-render this page, and calling refresh() as well would leave a prefetched link
 * on the old profile.
 */
export const switchProfileAction = authedAction(
	async (ctx, input: { pageId: string | null; content?: SwitchProfileContent }) => {
		const pageId = input?.pageId == null ? null : requireId(input.pageId, "page");
		if (pageId && !(await canPostAsPage(ctx.userId, pageId))) {
			throw new DomainError("You cannot act as this page", "forbidden");
		}
		if (input?.content) {
			const kind = input.content.kind;
			if (kind !== "post" && kind !== "event") throw new DomainError("Invalid content");
			await changeContentVoice(
				await viewerContextFor(ctx),
				{ kind, id: requireId(input.content.id, kind) },
				pageId,
			);
		}
		await writeActingPage(ctx.userId, pageId);
	},
	{ refresh: false },
);
