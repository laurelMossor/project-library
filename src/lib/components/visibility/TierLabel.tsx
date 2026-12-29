import type { ContentVisibility } from "@prisma/client";
import { CONTENT_VISIBILITY } from "@/lib/const/content-visibility";

/** Followers only, for anyone who can see the item. Unlisted, only for someone who may edit it. */
export function TierLabel({ tier, canEdit }: { tier: ContentVisibility; canEdit?: boolean }) {
	const info = CONTENT_VISIBILITY[tier];
	const show = info.group === "PRIVATE" || (!info.onExplore && canEdit);
	if (!show) return null;
	return (
		<span className="px-3 py-1 text-xs font-semibold text-dusty-grey border border-soft-grey rounded-full">
			{info.label}
		</span>
	);
}
