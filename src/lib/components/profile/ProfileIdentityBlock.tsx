import { ProfileEntity } from "@/lib/types/profile";
import { ProfileHeader } from "./ProfileHeader";
import { ProfileButtons } from "./ProfileButtons";
import { JoinButton } from "./JoinButton";
import type { MembershipStatus } from "@/lib/types/connections";
import type { FollowState } from "@/lib/actions/follow";

/**
 * Public profile header + follow/join action column for a non-owner viewer.
 * Shared by the full profile render ([handle]/page.tsx) and the locked-preview
 * stub, so the header/button layout lives in exactly one place.
 */
export function ProfileIdentityBlock({
	profile,
	membership,
	followState,
	identityOnly = false,
}: {
	profile: ProfileEntity;
	/** The viewer's standing on the page (page profiles only), for the Join / Leave button. */
	membership?: MembershipStatus;
	/** Follow label for the profile the viewer is on. Omit it and the button has nothing to show. */
	followState?: FollowState;
	identityOnly?: boolean;
}) {
	const isPage = profile.type === "PAGE";
	const id = profile.data.id;

	return (
		<div className="flex items-start justify-between gap-4">
			<ProfileHeader profile={profile} isOwnProfile={false} identityOnly={identityOnly} />
			<div className="flex flex-col gap-2 w-36 shrink-0">
				<ProfileButtons entityId={id} entityType={isPage ? "page" : "user"} profileVisibility={profile.data.profileVisibility} followState={followState} />
				{isPage && membership && (
					<JoinButton pageId={id} membershipPolicy={profile.data.membershipPolicy} membership={membership} />
				)}
			</div>
		</div>
	);
}
