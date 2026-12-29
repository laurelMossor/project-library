"use client";

import { useState } from "react";
import type { ContentVisibility } from "@prisma/client";
import {
	CONTENT_VISIBILITY,
	EVENT_VISIBILITIES,
	POST_VISIBILITIES,
	isVisibilityAllowed,
	limitVisibility,
	visibilityOption,
	type PostedOnProfile,
	type Speaker,
} from "@/lib/const/content-visibility";
import { DropdownShell } from "@/lib/components/profile/DropdownShell";
import { VisibilitySelector } from "./VisibilitySelector";

type Props = {
	value: ContentVisibility;
	onChange: (visibility: ContentVisibility) => void;
	postedOn: PostedOnProfile;
	speaker: Speaker;
	/** Events may be invite-only; posts may not. */
	kind?: "post" | "event";
};

/** Who can see this draft. A choice the new place doesn't allow shows as the most it allows. */
export function ContentVisibilityPicker({ value, onChange, postedOn, speaker, kind = "post" }: Props) {
	const shown = limitVisibility(value, speaker, postedOn.contentSetting);
	const [open, setOpen] = useState(false);
	const settingLabel = CONTENT_VISIBILITY[postedOn.contentSetting].label;
	const options = (kind === "event" ? EVENT_VISIBILITIES : POST_VISIBILITIES).map((visibility) => ({
		...visibilityOption(visibility, postedOn),
		label: `${CONTENT_VISIBILITY[visibility].label}${visibility === postedOn.contentSetting ? " (default)" : ""}`,
		disabledReason: isVisibilityAllowed(visibility, speaker, postedOn.contentSetting)
			? undefined
			: `${postedOn.name || "This page"} is set to ${settingLabel}.`,
	}));

	return (
		<DropdownShell
			label="Who can see this"
			optionCount={options.length}
			open={open}
			onOpenChange={setOpen}
			trigger={<span className="text-sm text-rich-brown">{CONTENT_VISIBILITY[shown].label}</span>}
		>
			<VisibilitySelector
				value={shown}
				onChange={(next) => { onChange(next); setOpen(false); }}
				options={options}
				name="contentVisibility"
				legend="Who can see this"
				hideLegend
			/>
		</DropdownShell>
	);
}
