import { getEventById } from "@/lib/utils/server/event";
import { getUserById } from "@/lib/utils/server/user";
import { getRsvpByEmail, getRsvpCounts, getRsvpsByEvent } from "@/lib/utils/server/rsvp";
import { getEventComments } from "@/lib/utils/server/comment";
import { auth } from "@/lib/auth";
import { notFound } from "next/navigation";
import { EventPageClient } from "@/lib/components/event/EventPageClient";
import { getUserDisplayName } from "@/lib/types/user";
import type { RsvpStatus } from "@/lib/types/rsvp";
import type { CardUser } from "@/lib/types/card";
import { getViewerContext, isContentOwner, isEventViewable, voicesThatCanView } from "@/lib/utils/server/visibility";
import { canEditContent, canModerateContent } from "@/lib/utils/server/permission";

type Props = {
	params: Promise<{ id: string }>;
};

export default async function EventDetailPage({ params }: Props) {
	const { id } = await params;
	const [event, session, viewer] = await Promise.all([getEventById(id), auth(), getViewerContext()]);

	if (!event) {
		notFound();
	}

	// The one detail gate, as the profile the viewer is on: a DRAFT only to a profile that may edit
	// it (losing the page role hides a page-spoken draft even from its creator), then the event's own
	// visibility. Not viewable → 404.
	if (!(await isEventViewable(event, viewer))) {
		notFound();
	}

	// Once it's visible, the edit controls come from the person's roles.
	const authority = { userId: event.userId, asPageId: event.asPageId, pageId: event.pageId };
	const [canEdit, canModerate, isOrganizer] = session?.user?.id
		? await Promise.all([
			canEditContent(session.user.id, authority),
			canModerateContent(session.user.id, authority),
			isContentOwner(viewer, authority),
		])
		: [false, false, false];

	let initialName: string | undefined;
	let initialEmail: string | undefined;
	let existingRsvpStatus: RsvpStatus | undefined;
	let initialGuestName: string | null | undefined;
	let initialHasPlusOne: boolean | undefined;
	let memberUser: CardUser | undefined;

	// For published events, pre-fill RSVP and surface any existing RSVP for logged-in users
	if (session?.user?.id && event.status === "PUBLISHED") {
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
			}
		}
	}

	// Published events carry a comment thread and RSVPs; drafts can't be commented on or RSVPed to yet.
	// The attendee list (names + emails) is the organizer's view, seen from a profile that may edit the
	// event: yourself with your roles, or the page that speaks it — not some other page you act as.
	const isPublished = event.status === "PUBLISHED";
	const [comments, rsvpCounts, rsvps, commentVoices] = await Promise.all([
		isPublished ? getEventComments(id) : [],
		isPublished ? getRsvpCounts(id) : null,
		isPublished && isOrganizer ? getRsvpsByEvent(id) : null,
		isPublished && session?.user?.id ? voicesThatCanView(session.user.id, { type: "EVENT", id }) : Promise.resolve([]),
	]);

	return (
		<EventPageClient
			event={event}
			comments={comments}
			canEdit={canEdit}
			canModerate={canModerate}
			isLoggedIn={!!session?.user}
			initialName={initialName}
			initialEmail={initialEmail}
			existingRsvpStatus={existingRsvpStatus}
			initialGuestName={initialGuestName}
			initialHasPlusOne={initialHasPlusOne}
			memberUser={memberUser}
			rsvpCounts={rsvpCounts}
			rsvps={rsvps}
			commentVoices={commentVoices}
		/>
	);
}
