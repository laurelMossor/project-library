"use server";

import { authedAction, requireId } from "@/lib/utils/server/action";
import { DomainError } from "@/lib/utils/server/domain-error";
import { changeContentVoice } from "@/lib/utils/server/content-voice";
import { viewerContextFor } from "@/lib/utils/server/visibility";

/**
 * Change who speaks a draft post or event. The author picker runs this as `switchProfile`'s
 * `before` step, then switches the session to the same voice. No refresh here: the page re-renders
 * once, after the switch, already as the new profile — a render now would still be the old profile,
 * which may not see the re-placed draft.
 */
export const setContentVoiceAction = authedAction(
	async (ctx, input: { kind: "post" | "event"; id: string; pageId: string | null }) => {
		const kind = input?.kind;
		if (kind !== "post" && kind !== "event") throw new DomainError("Invalid content");
		const pageId = input.pageId == null ? null : requireId(input.pageId, "page");
		await changeContentVoice(await viewerContextFor(ctx), { kind, id: requireId(input.id, kind) }, pageId);
	},
	{ refresh: false },
);
