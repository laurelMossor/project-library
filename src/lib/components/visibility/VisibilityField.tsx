"use client";

import { VisibilitySelector } from "./VisibilitySelector";
import { SettingsSection } from "@/lib/components/profile/profile-settings/SettingsSection";
import { useInlineField } from "@/lib/hooks/useInlineField";
import { useInlineEditSession } from "@/lib/hooks/useInlineEditSession";
import type { ProfileVisibility, ContentVisibility } from "@prisma/client";
import {
	allowedContentSetting,
	contentSettingsFor,
	contentVisibilityToSave,
	CONTENT_VISIBILITY,
	isVisibilityAllowed,
	NEW_PROFILE_VISIBILITY,
	visibilityOption,
	visibilitiesMovedBy,
	type SentVisibility,
} from "@/lib/const/content-visibility";

/**
 * What a settings save sends when either visibility field changed: both, as the form shows them.
 * The content field itself is not overwritten, so toggling Private and back still has the previous choice.
 */
export function shownVisibilityFields(
	stored: { profileVisibility: ProfileVisibility; contentVisibility: ContentVisibility },
	fields: Record<string, unknown>,
): Record<string, unknown> {
	if (fields.profileVisibility === undefined && fields.contentVisibility === undefined) return fields;
	const sent = fields as SentVisibility;
	return {
		...fields,
		profileVisibility: sent.profileVisibility ?? stored.profileVisibility,
		contentVisibility: contentVisibilityToSave(stored, sent),
	};
}

/**
 * What a Content Visibility change will move, in words. Worked out from `visibilitiesMovedBy`, the rule the
 * save applies, so the two can't disagree. On a page, a member post can't be wider than the setting,
 * so narrowing it also moves member posts that only the old setting allowed.
 */
export function moveNotice(c: {
	profileType: "USER" | "PAGE";
	isPrivate: boolean;
	from: ContentVisibility;
	to: ContentVisibility;
}): string | null {
	if (c.from === c.to) return null;
	const oldLabel = CONTENT_VISIBILITY[c.from].label;
	const newLabel = CONTENT_VISIBILITY[c.to].label;
	const own = c.isPrivate
		? `Your ${oldLabel} posts and events will become ${newLabel}.`
		: `Posts and events that are ${oldLabel} will become ${newLabel}.`;
	if (c.profileType !== "PAGE") return own;
	const ownMoves = visibilitiesMovedBy("PROFILE_ITSELF", c.from, c.to);
	const memberMoves = visibilitiesMovedBy("PERSON_ON_PAGE", c.from, c.to)
		.filter((visibility) => !ownMoves.includes(visibility) && isVisibilityAllowed(visibility, "PERSON_ON_PAGE", c.from));
	if (memberMoves.length === 0) return own;
	const labels = memberMoves.map((visibility) => CONTENT_VISIBILITY[visibility].label).join(" or ");
	return `${own} Member posts that are ${labels} will also become ${newLabel}.`;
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
	/** Whose posts the descriptions name, and its stored visibility (a new profile's when missing). */
	profile: {
		type: "USER" | "PAGE";
		name: string;
		profileVisibility?: ProfileVisibility | null;
		contentVisibility?: ContentVisibility | null;
	};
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
	profile,
	showMoveNotice = true,
}: Props) {
	const initialProfileVisibility = profile.profileVisibility ?? NEW_PROFILE_VISIBILITY.profileVisibility;
	const initialContentVisibility = profile.contentVisibility ?? NEW_PROFILE_VISIBILITY.contentVisibility;
	const session = useInlineEditSession();
	const canEdit = session?.canEdit ?? false;
	const profileField = useInlineField<ProfileVisibility>("profileVisibility", initialProfileVisibility);
	const content = useInlineField<ContentVisibility>("contentVisibility", initialContentVisibility);

	const shownContent = allowedContentSetting(profileField.value, content.value);
	const contentOptions = contentSettingsFor(profileField.value).map((visibility) => visibilityOption(visibility, profile));

	const notice = showMoveNotice
		? moveNotice({
			profileType: profile.type,
			isPrivate: profileField.value === "PRIVATE",
			from: initialContentVisibility,
			to: shownContent,
		})
		: null;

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
