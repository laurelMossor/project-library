"use client";

import { useState } from "react";
import type { ContentVisibility } from "@prisma/client";
import {
	CONTENT_TIERS,
	EVENT_TIERS,
	POST_TIERS,
	isTierAllowed,
	limitTier,
	tierDescription,
	type Speaker,
} from "@/lib/const/content-visibility";
import { DropdownShell } from "@/lib/components/profile/DropdownShell";
import { VisibilitySelector } from "./VisibilitySelector";

type PostedOn = { type: "USER" | "PAGE"; name: string; contentSetting: ContentVisibility };

type Props = {
	value: ContentVisibility;
	onChange: (tier: ContentVisibility) => void;
	postedOn: PostedOn;
	speaker: Speaker;
	/** Events may be invite-only; posts may not. */
	kind?: "post" | "event";
};

/** Who can see this draft. A choice the new place doesn't allow shows as the most it allows. */
export function ContentVisibilityPicker({ value, onChange, postedOn, speaker, kind = "post" }: Props) {
	const shown = limitTier(value, speaker, postedOn.contentSetting);
	const [open, setOpen] = useState(false);
	const settingLabel = CONTENT_TIERS[postedOn.contentSetting].label;
	const options = (kind === "event" ? EVENT_TIERS : POST_TIERS).map((tier) => ({
		value: tier,
		label: `${CONTENT_TIERS[tier].label}${tier === postedOn.contentSetting ? " (default)" : ""}`,
		description: tierDescription(tier, postedOn),
		group: CONTENT_TIERS[tier].group === "PRIVATE" ? "Private" : "Public",
		disabledReason: isTierAllowed(tier, speaker, postedOn.contentSetting)
			? undefined
			: `${postedOn.name || "This page"} is set to ${settingLabel}.`,
	}));

	return (
		<DropdownShell
			label="Who can see this"
			optionCount={options.length}
			open={open}
			onOpenChange={setOpen}
			trigger={<span className="text-sm text-rich-brown">{CONTENT_TIERS[shown].label}</span>}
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
