import type { ContentVisibility } from "@prisma/client";
import { ProfileEntity, getProfileDisplayName } from "@/lib/types/profile";
import { CenteredLayout } from "@/lib/components/layout/CenteredLayout";
import { ProfileIdentityBlock } from "@/lib/components/profile/ProfileIdentityBlock";
import type { MembershipStatus } from "@/lib/types/connections";
import type { FollowState } from "@/lib/actions/follow";

type LockedEventPreviewProps = {
	visibility: ContentVisibility;
	/** Where the event lives: whose followers a Followers-only event is for. */
	postedOn: ProfileEntity;
	/** Who is hosting it, when that's someone other than where it lives (a member's event on a page). */
	hostedByName: string | null;
	membership?: MembershipStatus;
	followState?: FollowState;
};

/**
 * Stub for a Followers-only or Invite-only event the viewer can't open (VISIBILITY_RULES §5.3).
 * Shows who it belongs to, with the follow (or join) button, and why it's locked. Never the
 * title, time, place, description or photos.
 */
export function LockedEventPreview({ visibility, postedOn, hostedByName, membership, followState }: LockedEventPreviewProps) {
	const name = getProfileDisplayName(postedOn);
	const notice = visibility === "INVITE_ONLY"
		? "This event is invite only. Ask the host for an invite."
		: `Only followers of ${name} can see this event.`;

	return (
		<CenteredLayout maxWidth="6xl">
			<div className="flex flex-col gap-6">
				<ProfileIdentityBlock profile={postedOn} membership={membership} followState={followState} identityOnly />

				<div className="rounded-lg border border-soft-grey/60 bg-soft-grey/10 px-6 py-8 text-center">
					<p className="text-base font-semibold text-rich-brown">This event is private</p>
					<p className="mt-1 text-sm text-dusty-grey">{notice}</p>
					{hostedByName && <p className="mt-1 text-sm text-dusty-grey">Hosted by {hostedByName}.</p>}
				</div>
			</div>
		</CenteredLayout>
	);
}
