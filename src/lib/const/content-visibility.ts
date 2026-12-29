// Who a post or event reaches. Pure constants plus a type-only Prisma import
// (erased from client bundles), so the picker and the server share one definition.
// Wider and narrower are `order` only. Profile Visibility is a different field.

import type { ContentVisibility, ProfileVisibility } from "@prisma/client";

/**
 * Who a visibility is for: who can view it, see it in a collection, and be told about it — one answer
 * for all three (`contentVisibleTo`). Each audience is no larger than the one before it, in `order`
 * (pinned by a test): everyone, then the followers and members of where it lives, then that page's
 * admins and editors. Hosts, invitees and people who RSVPed reach an event on any visibility, beside this.
 */
export type VisibilityAudience = "EVERYONE" | "FOLLOWERS_AND_MEMBERS" | "PAGE_MANAGERS";

/** Smallest last. The visibility-order test checks `CONTENT_VISIBILITY` against this. */
export const AUDIENCE_ORDER = ["EVERYONE", "FOLLOWERS_AND_MEMBERS", "PAGE_MANAGERS"] as const satisfies readonly VisibilityAudience[];

type VisibilityRow = {
	order: number;
	audience: VisibilityAudience;
	/**
	 * Who sees it on Explore, by where it's posted; null is no one. Its own column: Listed and
	 * Unlisted share an audience but differ here, and Invite only is on Explore for no one.
	 */
	explore: Exclude<VisibilityAudience, "PAGE_MANAGERS"> | null;
	/** Someone outside the audience who has the link sees a locked stub, not a 404 (events only, §5.3). */
	lockedStub: boolean;
	/** A profile's Content Visibility setting — not an event-only visibility. */
	profileSetting: boolean;
	group: "PUBLIC" | "PRIVATE";
	label: string;
};

export const CONTENT_VISIBILITY = {
	LISTED:         { order: 0, audience: "EVERYONE",              explore: "EVERYONE", lockedStub: false, profileSetting: true,  group: "PUBLIC",  label: "Listed" },
	UNLISTED:       { order: 1, audience: "EVERYONE",              explore: "FOLLOWERS_AND_MEMBERS", lockedStub: false, profileSetting: true,  group: "PUBLIC",  label: "Unlisted" },
	FOLLOWERS_ONLY: { order: 2, audience: "FOLLOWERS_AND_MEMBERS", explore: "FOLLOWERS_AND_MEMBERS", lockedStub: true,  profileSetting: true,  group: "PRIVATE", label: "Followers only" },
	INVITE_ONLY:    { order: 3, audience: "PAGE_MANAGERS",         explore: null,       lockedStub: true,  profileSetting: false, group: "PRIVATE", label: "Invite only" },
} as const satisfies Record<ContentVisibility, VisibilityRow>;

/** Widest first. `order` is the only definition of wider and narrower. */
export const VISIBILITIES = (Object.keys(CONTENT_VISIBILITY) as ContentVisibility[]).sort((a, b) => CONTENT_VISIBILITY[a].order - CONTENT_VISIBILITY[b].order);
export const PROFILE_SETTING_VISIBILITIES = VISIBILITIES.filter((visibility) => CONTENT_VISIBILITY[visibility].profileSetting);
export const POST_VISIBILITIES = PROFILE_SETTING_VISIBILITIES;
export const EVENT_VISIBILITIES = VISIBILITIES;
export const isContentVisibility = (value: unknown): value is ContentVisibility => typeof value === "string" && Object.hasOwn(CONTENT_VISIBILITY, value);
export const narrowerVisibility = (a: ContentVisibility, b: ContentVisibility) => (CONTENT_VISIBILITY[a].order > CONTENT_VISIBILITY[b].order ? a : b);

// ── Which Content Visibility a profile may have (R7) ─────────────
// A public profile may use any visibility. A private profile may only be Followers only (R7).
const CONTENT_SETTINGS_FOR_PROFILE = {
	PUBLIC: PROFILE_SETTING_VISIBILITIES,
	PRIVATE: PROFILE_SETTING_VISIBILITIES.filter((visibility) => CONTENT_VISIBILITY[visibility].group === "PRIVATE"),
} satisfies Record<ProfileVisibility, readonly ContentVisibility[]>;
export const contentSettingsFor = (profile: ProfileVisibility): readonly ContentVisibility[] => CONTENT_SETTINGS_FOR_PROFILE[profile];
/** The Content Visibility a profile ends up with: what was wanted, or the allowed one reaching fewest people. The form shows this; the server saves it through `contentVisibilityToSave`. */
export function allowedContentSetting(profile: ProfileVisibility, wanted: ContentVisibility): ContentVisibility {
	const allowed = contentSettingsFor(profile);
	return allowed.includes(wanted) ? wanted : allowed[allowed.length - 1];
}

// ── How many people each Posting as may reach (R2, R3) ───────────
/** Who it's posted as: the profile itself, or a person posting to a page (a member post). Not a role. */
export type Speaker = "PROFILE_ITSELF" | "PERSON_ON_PAGE";
/** The only place that tells the two apart. */
export const whoIsSpeaking = (c: { pageId: string | null; asPageId: string | null }): Speaker => (c.pageId !== null && c.asPageId === null ? "PERSON_ON_PAGE" : "PROFILE_ITSELF");

const WIDEST_VISIBILITY_ALLOWED = {
	PROFILE_ITSELF: () => VISIBILITIES[0],
	PERSON_ON_PAGE: (contentSetting: ContentVisibility) => contentSetting,
} satisfies Record<Speaker, (contentSetting: ContentVisibility) => ContentVisibility>;
export const widestVisibilityAllowed = (speaker: Speaker, contentSetting: ContentVisibility) => WIDEST_VISIBILITY_ALLOWED[speaker](contentSetting);
export const limitVisibility = (visibility: ContentVisibility, speaker: Speaker, contentSetting: ContentVisibility) => narrowerVisibility(visibility, widestVisibilityAllowed(speaker, contentSetting));
/** Whether a visibility is allowed where it's posted to (R3). A sent one that isn't is refused, never lowered (R9). */
export const isVisibilityAllowed = (visibility: ContentVisibility, speaker: Speaker, contentSetting: ContentVisibility) => limitVisibility(visibility, speaker, contentSetting) === visibility;

/**
 * What a draft form's save sends as its visibility: the one the picker shows (R9). Only a top-level
 * draft chooses one; an update or reply follows its parent, and a published item is locked.
 * `postedOn` is null when there is nothing to choose (a member post whose author lost their role).
 */
export function draftVisibilityField(
	content: {
		status: "DRAFT" | "PUBLISHED";
		contentVisibility: ContentVisibility;
		pageId: string | null;
		asPageId?: string | null;
		parentPostId?: string | null;
		eventId?: string | null;
	},
	chosen: ContentVisibility | undefined,
	postedOn: { contentSetting: ContentVisibility } | null | undefined,
): { contentVisibility?: ContentVisibility } {
	if (!postedOn || !isTopLevelDraft(content)) return {};
	const speaker = whoIsSpeaking({ pageId: content.pageId, asPageId: content.asPageId ?? null });
	return { contentVisibility: limitVisibility(chosen ?? content.contentVisibility, speaker, postedOn.contentSetting) };
}

/** Carry a visibility from one Content Visibility to another (a Content Visibility change, or a draft posted somewhere else):
 *  change it if it matched, then lower it to what's allowed. Always in that order. */
export const carryVisibilityOver = (c: { visibility: ContentVisibility; speaker: Speaker; from: ContentVisibility; to: ContentVisibility }) =>
	limitVisibility(c.visibility === c.from ? c.to : c.visibility, c.speaker, c.to);
/** The visibilities a Content Visibility change changes. Each lands on `to` (pinned by a test), so one bulk update is enough. */
export const visibilitiesMovedBy = (speaker: Speaker, from: ContentVisibility, to: ContentVisibility) =>
	VISIBILITIES.filter((visibility) => carryVisibilityOver({ visibility, speaker, from, to }) !== visibility);

const VISIBILITY_DESCRIPTIONS = {
	LISTED:         { USER: () => "Anyone. Shows on Explore and your profile.",                   PAGE: (page: string) => `Anyone. Shows on Explore and ${page}.` },
	UNLISTED: {
		USER: () => "Shows on Explore for people who follow you, and on your profile. Anyone with the link can open it.",
		PAGE: (page: string) => `Shows on Explore for followers and members of ${page}, and on ${page}. Anyone with the link can open it.`,
	},
	FOLLOWERS_ONLY: {
		USER: () => "Shows on Explore for people who follow you, and on your profile. Only they can open it.",
		PAGE: (page: string) => `Shows on Explore for followers and members of ${page}, and on ${page}. Only they can open it.`,
	},
	INVITE_ONLY:    { USER: () => "Only people you invite. Not on Explore.",                      PAGE: (page: string) => `Only people you invite. Not on Explore. ${page}'s admins and editors can see it too.` },
} satisfies Record<ContentVisibility, Record<"USER" | "PAGE", (name: string) => string>>;

export const visibilityDescription = (visibility: ContentVisibility, postedOn: { type: "USER" | "PAGE"; name: string }) =>
	VISIBILITY_DESCRIPTIONS[visibility][postedOn.type](postedOn.name || "this page");

/** A profile as it's posted to: who, by name, and its Content Visibility. Null where there is nothing to choose. */
export type PostedOnProfile = { type: "USER" | "PAGE"; name: string; contentSetting: ContentVisibility };

/** One visibility as a picker option, worded for where it's posted. */
export function visibilityOption(visibility: ContentVisibility, postedOn: { type: "USER" | "PAGE"; name: string }) {
	return {
		value: visibility,
		label: CONTENT_VISIBILITY[visibility].label,
		description: visibilityDescription(visibility, postedOn),
		group: CONTENT_VISIBILITY[visibility].group === "PRIVATE" ? ("Private" as const) : ("Public" as const),
	};
}

// ── A profile's two visibility fields ────────────────────────────
/** What a new user or page starts with. */
export const NEW_PROFILE_VISIBILITY = {
	profileVisibility: "PUBLIC",
	contentVisibility: "LISTED",
} as const satisfies { profileVisibility: ProfileVisibility; contentVisibility: ContentVisibility };

/** The two visibility fields as a request sent them. */
export type SentVisibility = { profileVisibility?: ProfileVisibility | null; contentVisibility?: ContentVisibility | null };

/**
 * The Content Visibility to store. `stored` is what's saved now; `sent` is this request.
 * Either field being sent can change the Content Visibility (a private profile can't be Listed).
 * The settings form shows the same answer (`shownVisibilityFields`).
 */
export function contentVisibilityToSave(
	stored: { profileVisibility: ProfileVisibility; contentVisibility: ContentVisibility },
	sent: SentVisibility,
): ContentVisibility {
	const profile = sent.profileVisibility ?? stored.profileVisibility;
	const content = sent.contentVisibility ?? stored.contentVisibility;
	return allowedContentSetting(profile, content);
}

/** A top-level draft: the only content that chooses its own visibility (R9). Updates and replies follow their parent. */
export const isTopLevelDraft = (c: { status: string; parentPostId?: string | null; eventId?: string | null }) =>
	c.status === "DRAFT" && !c.parentPostId && !c.eventId;
