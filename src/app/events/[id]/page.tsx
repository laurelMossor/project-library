import { getEventVisibleTo, listEventHosts, listEventInvites } from "@/lib/utils/server/event";
import type { Metadata } from "next";
import { absoluteUrl } from "@/lib/utils/server/url";
import { EVENT_DETAIL } from "@/lib/const/routes";
import { getUserByHandle, getUserById } from "@/lib/utils/server/user";
import { getRsvpByEmail, getRsvpCounts, getRsvpsByEvent, getWaitlistPosition } from "@/lib/utils/server/rsvp";
import { getAnonymousRsvp } from "@/lib/utils/server/rsvp-access";
import { getEventComments } from "@/lib/utils/server/comment";
import { countCancellationAudience } from "@/lib/utils/server/event-news";
import { getUpdates } from "@/lib/utils/server/post";
import { hasEnded } from "@/lib/utils/event-time";
import { auth } from "@/lib/auth";
import { notFound } from "next/navigation";
import { EventPageClient } from "@/lib/components/event/EventPageClient";
import { getUserDisplayName } from "@/lib/types/user";
import type { RsvpStatus } from "@/lib/types/rsvp";
import type { CardUser } from "@/lib/types/card";
import { getLockedEventStub, getViewerContext, postedOnProfileFor, UNAUTHED_VIEWER, voicesThatCanView, type ViewerContext } from "@/lib/utils/server/visibility";
import { canEditContent, canModerateContent, canPlaceContent, eventAuthority } from "@/lib/utils/server/permission";
import { postingRefusal } from "@/lib/utils/server/content-placement";
import { getPageByHandle } from "@/lib/utils/server/page";
import { followStateFor } from "@/lib/utils/server/follow";
import { getMembershipStatus } from "@/lib/utils/server/requests";
import { LockedEventPreview } from "@/lib/components/event/LockedEventPreview";
import type { ProfileEntity } from "@/lib/types/profile";

type Props = {
	params: Promise<{ id: string }>;
};

/**
 * An event the viewer can't open: a locked stub for a published Followers-only or Invite-only
 * event (§5.3), with who it belongs to and a follow button. Anything else is a 404.
 */
async function LockedEventOr404({ id, viewer }: { id: string; viewer: ViewerContext }) {
	const stub = await getLockedEventStub(id);
	if (!stub) notFound();
	const { postedOn, hostedBy } = stub;
	let profile: ProfileEntity | null = null;
	if (postedOn.type === "PAGE") {
		const page = await getPageByHandle(postedOn.handle);
		profile = page ? { type: "PAGE", data: page } : null;
	} else {
		const user = await getUserByHandle(postedOn.handle);
		profile = user ? { type: "USER", data: user } : null;
	}
	if (!profile) notFound();
	const [followState, membership] = await Promise.all([
		followStateFor(viewer, profile.type, profile.data.id),
		profile.type === "PAGE" ? getMembershipStatus(viewer.userId, profile.data.id) : Promise.resolve(undefined),
	]);
	return (
		<LockedEventPreview
			tier={stub.tier}
			postedOn={profile}
			hostedByName={hostedBy.handle !== postedOn.handle ? hostedBy.name : null}
			membership={membership}
			followState={followState}
		/>
	);
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
	const { id } = await params;
	const viewer = await getViewerContext();
	const [forViewer, unauthed] = viewer.userId
		? await Promise.all([
			getEventVisibleTo(id, viewer),
			getEventVisibleTo(id, UNAUTHED_VIEWER),
		])
		: await getEventVisibleTo(id, UNAUTHED_VIEWER).then((event) => [event, event] as const);

	// Not openable: a 404 or a locked stub. Either way the page says nothing and isn't indexed.
	if (!forViewer) return { title: "Event", robots: { index: false, follow: false } };

	const title = forViewer.title?.trim() || "Event";
	const ogTitle = unauthed?.title?.trim() || "Event";
	const description = unauthed?.content?.trim() || unauthed?.location || undefined;
	const image = unauthed?.images[0]?.url;
	const url = absoluteUrl(EVENT_DETAIL(id));
	const hideFromIndex = !unauthed || unauthed.contentVisibility === "INVITE_ONLY";
	return {
		title,
		description: unauthed ? description : undefined,
		robots: hideFromIndex ? { index: false, follow: false } : undefined,
		openGraph: {
			title: ogTitle,
			description,
			url,
			type: "website",
			images: image ? [{ url: image }] : undefined,
		},
		twitter: {
			card: image ? "summary_large_image" : "summary",
			title: ogTitle,
			description,
			images: image ? [image] : undefined,
		},
	};
}

export default async function EventDetailPage({ params }: Props) {
	const { id } = await params;
	const [session, viewer] = await Promise.all([auth(), getViewerContext()]);
	const event = await getEventVisibleTo(id, viewer);
	if (!event) return <LockedEventOr404 id={id} viewer={viewer} />;

	// Once it's visible, the edit controls come from the person's roles.
	const authority = eventAuthority(event);
	// canPlace: started the draft, or edits the page it speaks as. Only they discard it by leaving
	// and choose where it posts; every host edits it (§5.4).
	const [canEdit, canModerate, canPlace] = session?.user?.id
		? await Promise.all([
			canEditContent(session.user.id, authority),
			canModerateContent(session.user.id, authority),
			canPlaceContent(session.user.id, authority),
		])
		: [false, false, false];

	let initialName: string | undefined;
	let initialEmail: string | undefined;
	let existingRsvpStatus: RsvpStatus | undefined;
	let initialGuestName: string | null | undefined;
	let initialHasPlusOne: boolean | undefined;
	let memberUser: CardUser | undefined;
	let recognizedName: string | undefined;
	let waitlistPosition: number | null = null;

	// For published events, pre-fill RSVP: the signed-in account, or a recognized anonymous cookie.
	if (event.status === "PUBLISHED") {
		if (session?.user?.id) {
			const user = await getUserById(session.user.id);
			if (user) {
				initialName = getUserDisplayName(user);
				initialEmail = user.email;
				memberUser = {
					id: user.id,
					handle: user.handle,
					displayName: user.displayName,
					avatarImageId: user.avatarImageId,
					avatarImage: user.avatarImage,
				};
				const existingRsvp = await getRsvpByEmail(id, user.email);
				if (existingRsvp) {
					existingRsvpStatus = existingRsvp.status;
					initialHasPlusOne = existingRsvp.guests.length > 0;
					initialGuestName = existingRsvp.guests[0]?.name ?? null;
					waitlistPosition = await getWaitlistPosition(id, existingRsvp);
				}
			}
		} else {
			const anon = await getAnonymousRsvp(id);
			if (anon) {
				initialName = anon.name;
				initialEmail = anon.email;
				existingRsvpStatus = anon.status;
				initialHasPlusOne = anon.guests.length > 0;
				initialGuestName = anon.guests[0]?.name ?? null;
				recognizedName = anon.name;
				waitlistPosition = await getWaitlistPosition(id, anon);
			}
		}
	}

	// Published events carry a comment thread and RSVPs; drafts can't be commented on or RSVPed to yet.
	// Attendees and invites are for everyone who can moderate the event: its hosts, and the admins
	// and editors of the page it's on (§5.4, §5.8). Only those who can edit it change the invites.
	const isPublished = event.status === "PUBLISHED";
	const draft = canEdit && event.status === "DRAFT";
	// Computed here so the server and browser renders agree on whether the event is over.
	const ended = isPublished && hasEnded(event.eventDateTime, event.eventEndDateTime);
	const [comments, rsvpCounts, rsvps, commentVoices, postedOn, hosts, invites, cancelAudience, updates, publishRefusal] = await Promise.all([
		isPublished ? getEventComments(id) : [],
		isPublished ? getRsvpCounts(id) : null,
		isPublished && canModerate ? getRsvpsByEvent(id) : null,
		isPublished && session?.user?.id ? voicesThatCanView(session.user.id, { type: "EVENT", id }) : Promise.resolve([]),
		draft ? postedOnProfileFor(event, viewer) : Promise.resolve(null),
		listEventHosts(id),
		canModerate ? listEventInvites(id) : Promise.resolve([]),
		// Who a cancellation would tell — the confirm shows this count.
		canModerate && session?.user?.id && isPublished && !event.cancelledAt && !ended
			? countCancellationAudience(id, session.user.id)
			: Promise.resolve(null),
		isPublished ? getUpdates({ type: "EVENT", id }, viewer).then((u) => u ?? []) : Promise.resolve([]),
		// A host may not be allowed to post where a member's draft lives; say so before they try (R8).
		draft && session?.user?.id
			? postingRefusal(session.user.id, { pageId: event.pageId, asPageId: event.asPageId ?? null, showOnAuthorProfile: event.showOnAuthorProfile })
			: Promise.resolve(null),
	]);

	return (
		<EventPageClient
			event={event}
			comments={comments}
			canEdit={canEdit}
			canModerate={canModerate}
			canPlace={canPlace}
			mayPublishHere={publishRefusal === null}
			isLoggedIn={!!session?.user}
			initialName={initialName}
			initialEmail={initialEmail}
			existingRsvpStatus={existingRsvpStatus}
			initialGuestName={initialGuestName}
			initialHasPlusOne={initialHasPlusOne}
			memberUser={memberUser}
			recognizedName={recognizedName}
			waitlistPosition={waitlistPosition}
			rsvpCounts={rsvpCounts}
			rsvps={rsvps}
			commentVoices={commentVoices}
			postedOn={postedOn}
			hosts={hosts}
			invites={invites}
			ended={ended}
			cancelAudience={cancelAudience}
			updates={updates}
		/>
	);
}
