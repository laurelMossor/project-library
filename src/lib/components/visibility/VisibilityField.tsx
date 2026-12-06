"use client";

import { VisibilitySelector } from "./VisibilitySelector";
import { SettingsSection } from "@/lib/components/profile/profile-settings/SettingsSection";
import { useInlineField } from "@/lib/hooks/useInlineField";
import { useInlineEditSession } from "@/lib/hooks/useInlineEditSession";
import type { ProfileVisibility, ContentVisibility } from "@prisma/client";
import { allowedContentSetting, contentSettingsFor, CONTENT_TIERS, tierDescription } from "@/lib/const/content-visibility";

/**
 * What a settings save sends when either visibility field changed: both, as the form shows them.
 * The content field itself is not overwritten, so toggling Private and back still has the previous choice.
 */
export function shownVisibilityFields(
	stored: { profileVisibility: ProfileVisibility; contentVisibility: ContentVisibility },
	fields: Record<string, unknown>,
): Record<string, unknown> {
	if (fields.profileVisibility === undefined && fields.contentVisibility === undefined) return fields;
	const profile = (fields.profileVisibility ?? stored.profileVisibility) as ProfileVisibility;
	const content = (fields.contentVisibility ?? stored.contentVisibility) as ContentVisibility;
	return { ...fields, profileVisibility: profile, contentVisibility: allowedContentSetting(profile, content) };
}

const PROFILE_OPTIONS = [
	{
		value: "PUBLIC" as const,
		label: "Public",
		description: "Your full profile is visible to anyone and discoverable in search.",
	},
	{
		value: "PRIVATE" as const,
		label: "Private",
		description: "People only see your name and can request to follow you.",
	},
];

type Props = {
	/** Section header for the profile-access control (e.g. "Profile Visibility"). */
	profileSectionTitle: string;
	/** Section header for the content-distribution control (e.g. "Content Visibility"). */
	contentSectionTitle: string;
	initialProfileVisibility: ProfileVisibility;
	initialContentVisibility: ContentVisibility;
	/** Whose posts the descriptions name. */
	profile: { type: "USER" | "PAGE"; name: string };
	/** Setup and a new page have nothing to move yet. */
	showMoveNotice?: boolean;
};

/**
 * The two visibility controls, batched with the surrounding InlineEditSession.
 * A private profile may only be Followers only. The form shows that; the server saves it.
 */
export function VisibilityField({
	profileSectionTitle,
	contentSectionTitle,
	initialProfileVisibility,
	initialContentVisibility,
	profile,
	showMoveNotice = true,
}: Props) {
	const session = useInlineEditSession();
	const canEdit = session?.canEdit ?? false;
	const profileField = useInlineField<ProfileVisibility>("profileVisibility", initialProfileVisibility);
	const content = useInlineField<ContentVisibility>("contentVisibility", initialContentVisibility);

	const shownContent = allowedContentSetting(profileField.value, content.value);
	const contentOptions = contentSettingsFor(profileField.value).map((tier) => ({
		value: tier,
		label: CONTENT_TIERS[tier].label,
		description: tierDescription(tier, profile),
		group: CONTENT_TIERS[tier].group === "PRIVATE" ? "Private" : "Public",
	}));

	const oldLabel = CONTENT_TIERS[initialContentVisibility].label;
	const newLabel = CONTENT_TIERS[shownContent].label;
	const notice = !showMoveNotice || shownContent === initialContentVisibility
		? null
		: profileField.value === "PRIVATE"
			? `Your ${oldLabel} posts and events will become Followers only.`
			: `Posts and events that are ${oldLabel} will become ${newLabel}.`;

	return (
		<>
			<SettingsSection title={profileSectionTitle}>
				<VisibilitySelector
					value={profileField.value}
					onChange={profileField.setValue}
					options={PROFILE_OPTIONS}
					name="profileVisibility"
					legend="Who can see this profile"
					disabled={!canEdit}
				/>
			</SettingsSection>
			<SettingsSection title={contentSectionTitle}>
				<VisibilitySelector
					value={shownContent}
					onChange={content.setValue}
					options={contentOptions}
					name="contentVisibility"
					legend="Where your posts appear"
					disabled={!canEdit}
				/>
				{notice && <p className="text-sm text-dusty-grey mt-2">{notice}</p>}
			</SettingsSection>
		</>
	);
}
