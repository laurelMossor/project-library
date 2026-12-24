"use client";

import { useState } from "react";
import type { ContentVisibility } from "@prisma/client";
import { DropdownProfileSelector } from "@/lib/components/profile/DropdownProfileSelector";
import { PostToSelector } from "@/lib/components/profile/PostToSelector";
import { ContentVisibilityPicker } from "@/lib/components/visibility/ContentVisibilityPicker";
import { useActiveProfile } from "@/lib/contexts/ActiveProfileContext";
import { whoIsSpeaking } from "@/lib/const/content-visibility";

type PostedOn = { type: "USER" | "PAGE"; name: string; contentSetting: ContentVisibility };

type Props = {
	content: { kind: "post" | "event"; id: string };
	draft: {
		userId: string;
		asPageId: string | null;
		pageId: string | null;
		showOnAuthorProfile: boolean;
		page?: { name: string } | null;
	};
	onPostTo: (next: { pageId: string | null; showOnAuthorProfile: boolean }) => void;
	visibility: ContentVisibility;
	onVisibilityChange: (tier: ContentVisibility) => void;
	/** Where the draft will be posted. Absent means no visibility picker. */
	postedOn?: PostedOn | null;
};

/**
 * Where a post or event draft goes: who it posts as, then — under Advanced options — which
 * page it's on and who can see it. Advanced options starts open when either is already set.
 */
export function DraftPlacementFields({ content, draft, onPostTo, visibility, onVisibilityChange, postedOn }: Props) {
	const { currentUser } = useActiveProfile();
	const asPageId = draft.asPageId ?? null;
	const [advancedOpen, setAdvancedOpen] = useState(
		() => Boolean(draft.pageId) || Boolean(postedOn && visibility !== postedOn.contentSetting),
	);

	return (
		<div className="space-y-2">
			<DropdownProfileSelector
				label="Posting as"
				hint="Pages you can manage"
				value={asPageId}
				content={content}
				unavailableReason={(pageId) =>
					pageId === null && currentUser && draft.userId !== currentUser.id
						? "Only the person who started this draft can post it as themselves."
						: null
				}
			/>
			<details open={advancedOpen} onToggle={(e) => setAdvancedOpen(e.currentTarget.open)}>
				<summary className="cursor-pointer select-none text-sm font-medium text-misty-forest hover:text-rich-brown">
					Advanced options
				</summary>
				<div className="mt-2 space-y-2">
					{asPageId ? (
						<p className="text-xs text-dusty-grey">Posts as {draft.page?.name ?? "this page"} go on its page.</p>
					) : (
						<PostToSelector
							pageId={draft.pageId}
							showOnProfile={!draft.pageId || draft.showOnAuthorProfile}
							onChange={onPostTo}
						/>
					)}
					{postedOn && (
						<ContentVisibilityPicker
							value={visibility}
							onChange={onVisibilityChange}
							postedOn={postedOn}
							speaker={whoIsSpeaking({ pageId: draft.pageId, asPageId })}
							kind={content.kind}
						/>
					)}
				</div>
			</details>
		</div>
	);
}
