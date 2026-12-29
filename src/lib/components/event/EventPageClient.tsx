"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { EventItem, EventUpdateData } from "@/lib/types/event";
import { InlineEditSession } from "@/lib/components/inline-editable/InlineEditSession";
import { InlineEditable } from "@/lib/components/inline-editable/InlineEditable";
import { InlinePlaceholder } from "@/lib/components/inline-editable/InlinePlaceholder";
import { CoverImageEditor } from "@/lib/components/event/CoverImageEditor";
import { ImageEditModal } from "@/lib/components/images/ImageEditModal";
import { ImageLightbox } from "@/lib/components/images/ImageLightbox";
import { InlineDateTimePicker } from "@/lib/components/inline-editable/InlineDateTimePicker";
import { RsvpForm } from "@/lib/components/event/RsvpForm";
import { RsvpCounts } from "@/lib/components/event/RsvpCounts";
import { AttendeeList } from "@/lib/components/event/AttendeeList";
import { ShareButton } from "@/lib/components/ui/ShareButton";
import { AddToCalendar } from "@/lib/components/event/AddToCalendar";
import { EventUpdateComposer } from "@/lib/components/event/EventUpdateComposer";
import { EventHosts } from "@/lib/components/event/EventHosts";
import { EventInvites } from "@/lib/components/event/EventInvites";
import { EventCapacityField } from "@/lib/components/event/EventCapacityField";
import { EventFooterActions } from "@/lib/components/event/EventFooterActions";
import { TagsField } from "@/lib/components/tag/TagsField";
import { EventMap } from "@/lib/components/map/EventMap";
import { PostsList } from "@/lib/components/post/PostsList";
import { LocationField } from "@/lib/components/map/LocationField";
import { deleteEventAction, updateEventAction } from "@/lib/actions/event";
import { needsCancelBeforeDelete, type EventOpenState } from "@/lib/utils/event-time";
import { useAction } from "@/lib/hooks/useAction";
import { useDiscardEmptyDraftOnLeave } from "@/lib/hooks/useDiscardEmptyDraftOnLeave";
import { validateEventPublishable, type EventPublishCheck } from "@/lib/validations";
import { uploadAndAttachImage } from "@/lib/utils/image-client";
import { eventHasContent } from "@/lib/utils/content";
import { ProfileTag } from "@/lib/components/profile/ProfileTag";
import { DraftPlacementFields } from "@/lib/components/profile/DraftPlacementFields";
import { AddChip } from "@/lib/components/ui/AddChip";
import { MESSAGE_CONVERSATION, EVENTS, PUBLIC_PROFILE } from "@/lib/const/routes";
import { contentIdentity, draftAudience, publishRefusedHint, voiceRef } from "@/lib/utils/content-identity";
import { TierLabel } from "@/lib/components/visibility/TierLabel";
import { CONTENT_VISIBILITY, draftVisibilityField, type PostedOnProfile } from "@/lib/const/content-visibility";
import type { ContentVisibility } from "@prisma/client";
import { getBackToCollection } from "@/lib/hooks/useFilterParams";
import { PostPageShell } from "@/lib/components/layout/PostPageShell";
import { Breadcrumb } from "@/lib/components/layout/Breadcrumb";
import { ContentCard } from "@/lib/components/layout/ContentCard";
import { PostContentArea } from "@/lib/components/layout/PostContentArea";
import { DashedPlaceholder } from "@/lib/components/ui/DashedPlaceholder";
import { LocalDate } from "@/lib/components/ui/LocalDate";
import { CommentSection } from "@/lib/components/comment/CommentSection";
import { useInlineEditSession } from "@/lib/hooks/useInlineEditSession";
import type { PostItem } from "@/lib/types/post";
import { useInlineField } from "@/lib/hooks/useInlineField";
import type { RsvpCountSummary, RsvpItem, ViewerRsvp } from "@/lib/types/rsvp";
import type { SavePayload } from "@/lib/types/inline-edit";
import type { CommentItem } from "@/lib/types/comment";
import type { EventHostList, EventInviteItem } from "@/lib/types/event";

type EventPageClientProps = {
	event: EventItem;
	comments: CommentItem[];
	canEdit: boolean;
	canModerate: boolean;
	/** Started the draft, or edits the page it speaks as: chooses where it posts, and discards it by leaving. */
	canPlace: boolean;
	/** False when the viewer may not post where this draft lives, so they can't publish it (R8). */
	mayPublishHere: boolean;
	isLoggedIn: boolean;
	/** The RSVP form's prefill for this viewer; null when there's nothing to prefill. */
	viewerRsvp: ViewerRsvp | null;
	/** Server-rendered RSVP data: null until the event is published. `rsvps` is the organizer's attendee list only. */
	rsvpCounts: RsvpCountSummary | null;
	rsvps: RsvpItem[] | null;
	/** Profiles the viewer can speak as that can see this event (null = personal). */
	commentVoices: (string | null)[];
	/** Set for a draft the viewer may edit. Absent means no visibility picker. */
	postedOn?: PostedOnProfile | null;
	hosts: EventHostList | null;
	invites: EventInviteItem[];
	/** Open, or why not (computed on the server). Only an open event shows the RSVP form, Add to calendar and Cancel event. */
	openState: EventOpenState;
	/** How many people a cancellation would tell; null when the viewer can't cancel. */
	cancelAudience: number | null;
	/** The event's updates, gated on the server. */
	updates: PostItem[];
};

/**
 * Inner content — must be inside <InlineEditSession> to access editSession context.
 * `event` comes straight from the server render: every save is a Server Action that
 * refreshes the page, so this prop is always the current server state.
 */
function EventPageContent({
	event,
	canEdit,
	canModerate,
	canPlace,
	isLoggedIn,
	viewerRsvp,
	rsvpCounts,
	rsvps,
	postedOn,
	hosts,
	invites,
	openState,
	cancelAudience,
	updates,
}: Omit<EventPageClientProps, "comments" | "commentVoices" | "mayPublishHere">) {
	const editSession = useInlineEditSession();
	const { run: saveEvent } = useAction(updateEventAction);
	const [editingField, setEditingField] = useState<string | null>(null);
	const [composing, setComposing] = useState(false);

	const isDraft = event.status === "DRAFT";
	const isPublished = event.status === "PUBLISHED";
	const isCancelled = Boolean(event.cancelledAt);
	// Taking RSVPs: published, not cancelled, not over (worked out on the server, not by this browser's clock).
	const rsvpOpen = openState === "open";
	const mustCancelBeforeDelete = needsCancelBeforeDelete(openState, rsvpCounts?.attendees ?? 0);
	const [isEditing, setIsEditing] = useState(isDraft);
	const [coverModalOpen, setCoverModalOpen] = useState(false);
	const [coverLightboxOpen, setCoverLightboxOpen] = useState(false);
	const coverImageUrl = event.images?.[0]?.url || null;

	// Cover upload is immediate (like avatars): attach on modal Save. replace:true swaps out
	// any existing cover in one call, and the attach action refreshes the banner from the server.
	async function handleCoverSave({ file }: { file: File | null }) {
		if (!file) return;
		await uploadAndAttachImage({ file, folder: "event-covers", type: "EVENT", targetId: event.id, replace: true });
	}

	// Session-backed fields — dirtyFields is the single source of truth.
	// displayContent renders these values so edited text is visible on blur.
	const { value: title, setValue: setTitle } = useInlineField("title", event.title);
	const { value: content, setValue: setContent } = useInlineField("content", event.content);
	const { value: tags, setValue: setTags } = useInlineField<string[]>("tags", event.tags);
	// Location fields are interdependent — all three update together on select
	const { value: locationDisplay, setValue: setLocationDisplay } = useInlineField<string | null>("location", event.location);
	const { value: latValue, setValue: setLat } = useInlineField<number | null>("latitude", event.latitude);
	const { value: lngValue, setValue: setLng } = useInlineField<number | null>("longitude", event.longitude);
	const { value: visibility, setValue: setVisibility } = useInlineField<ContentVisibility>("contentVisibility", event.contentVisibility);

	// Drop out of edit mode when the event transitions to PUBLISHED
	useEffect(() => {
		if (event.status === "PUBLISHED") setIsEditing(false);
	}, [event.status]);

	// When the person who started it leaves an unpublished EMPTY draft, delete it silently. Another
	// host leaving it never does: that would delete someone else's draft (§5.5). eventHasContent counts a
	// cover image (attached immediately), so a cover-only draft survives, and so does an unsaved edit.
	const coverCount = event.images?.length ?? 0;
	const visibilityDirty = editSession ? "contentVisibility" in editSession.dirtyFields : false;
	const changeCount = Math.max(0, (editSession?.changeCount ?? 0) - (visibilityDirty ? 1 : 0));
	const eventId = event.id;
	useDiscardEmptyDraftOnLeave({
		discardable: isDraft && canPlace,
		hasContent: eventHasContent({ title: event.title, content: event.content, location: event.location, imageCount: coverCount }) || changeCount > 0,
		discard: () => void deleteEventAction({ id: eventId }),
	});

	const { voice, placedIn } = contentIdentity({
		user: event.user,
		page: event.page ?? null,
		asPageId: event.asPageId ?? null,
	});

	const handlePostTo = (next: { pageId: string | null; showOnAuthorProfile: boolean }) =>
		saveEvent({ id: event.id, data: { asPageId: null, ...next } });

	return (
		<>
			{/* Draft banner */}
			{isDraft && canEdit && (
				<div className="bg-alice-blue px-6 py-3 text-center text-sm font-medium text-whale-blue">
					{draftAudience("event", event.asPageId ? (event.page?.name ?? "this page") : null)}
				</div>
			)}

			{/* Cover image */}
			<CoverImageEditor
				imageUrl={coverImageUrl}
				canEdit={canEdit && isEditing}
				onEdit={() => setCoverModalOpen(true)}
				onOpen={coverImageUrl ? () => setCoverLightboxOpen(true) : undefined}
			/>
			{coverLightboxOpen && coverImageUrl && (
				<ImageLightbox src={coverImageUrl} alt="Event cover" onClose={() => setCoverLightboxOpen(false)} />
			)}
			{canEdit && coverModalOpen && (
				<ImageEditModal
					isOpen
					onClose={() => setCoverModalOpen(false)}
					title={coverImageUrl ? "Change cover" : "Add cover image"}
					previewShape="rect"
					existingImageUrl={coverImageUrl}
					onSave={handleCoverSave}
				/>
			)}

			<PostContentArea>
				{/* Title */}
				<InlineEditable
					canEdit={canEdit && isEditing}
					isEditing={editingField === "title"}
					onEditStart={() => setEditingField("title")}
					onCancel={() => setEditingField(null)}
					displayContent={
						<h1 className={`text-4xl leading-tight ${title ? "font-bold text-rich-brown" : "font-normal italic text-misty-forest/50"}`}>
							{(title as string) || (canEdit ? "Event name" : "Untitled Event")}
						</h1>
					}
					editContent={
						<input
							type="text"
							value={(title as string) || ""}
							onChange={(e) => setTitle(e.target.value)}
							onBlur={() => setEditingField(null)}
							onKeyDown={(e) => {
								if (e.key === "Enter") {
									e.preventDefault();
									setEditingField(null);
									editSession?.saveAll();
								}
							}}
							placeholder="Event name"
							className="w-full text-4xl font-bold text-rich-brown border-b-2 border-rich-brown/20 pb-1 focus:outline-none focus:border-rich-brown bg-transparent"
							maxLength={150}
							autoFocus
						/>
					}
				/>

				{/* Date & time — batched into session via useInlineField */}
				<InlineDateTimePicker
					eventDateTime={event.eventDateTime}
					eventEndDateTime={event.eventEndDateTime}
					eventTimezone={event.eventTimezone}
					canEdit={canEdit && isEditing}
				/>

				{/* Add to calendar + Share, right under the time */}
				{isPublished && (
					<div className="flex flex-wrap gap-3 items-center">
						{rsvpOpen && <AddToCalendar event={event} />}
						<ShareButton title={event.title || undefined} />
					</div>
				)}

				{/* Hosts (in the author's place) + actions */}
				<div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
					<div className="flex-1 space-y-2">
						{canPlace && isDraft && (
							<DraftPlacementFields
								content={{ kind: "event", id: event.id }}
								draft={{
									userId: event.userId,
									asPageId: event.asPageId ?? null,
									pageId: event.pageId,
									showOnAuthorProfile: event.showOnAuthorProfile,
									page: event.page ?? null,
								}}
								onPostTo={handlePostTo}
								visibility={visibility}
								onVisibilityChange={setVisibility}
								postedOn={postedOn}
							/>
						)}
						{hosts ? (
							<EventHosts
								eventId={event.id}
								hosts={hosts}
								voice={voice}
								canEdit={canEdit && isEditing}
								placedIn={placedIn}
								hidePostedAs={canPlace && isDraft}
								isDraft={isDraft}
								lockedVisibilityLabel={CONTENT_VISIBILITY[event.contentVisibility].lockedStub ? CONTENT_VISIBILITY[event.contentVisibility].label : null}
							/>
						) : !(canPlace && isDraft) && (
							<ProfileTag
								entity={voice}
								size="md"
								asLink
								trailing={placedIn ? (
									<Link href={PUBLIC_PROFILE(placedIn.handle)} className="text-dusty-grey font-normal">
										{" › "}{placedIn.name}
									</Link>
								) : undefined}
							/>
						)}
					</div>

					<div className="flex flex-wrap gap-3 items-center">
						{isCancelled && (
							<span className="px-3 py-1 text-xs font-semibold uppercase tracking-wide text-novel-red border border-novel-red rounded-full">
								Cancelled
							</span>
						)}
						{isLoggedIn && !canEdit && (
							<Link
								href={MESSAGE_CONVERSATION(voiceRef({ userId: event.userId, asPageId: event.asPageId ?? null }))}
								className="px-3 py-1 text-sm font-medium border border-soft-grey rounded-full hover:bg-grey-white transition-colors"
							>
								Message
							</Link>
						)}
						<TierLabel tier={event.contentVisibility} canEdit={canEdit} />
					</div>
				</div>

				{isPublished && (
					<LocalDate
						value={event.createdAt}
						mode="absolute"
						prefix="Posted "
						className="text-xs text-dusty-grey"
					/>
				)}

				{/* Description */}
				{(Boolean(content) || (canEdit && isEditing)) && (
				<InlineEditable
					canEdit={canEdit && isEditing}
					isEditing={editingField === "content"}
					onEditStart={() => setEditingField("content")}
					onCancel={() => setEditingField(null)}
					displayContent={(() => {
						const body = (
							<InlinePlaceholder value={content as string} placeholder="What should people know?">
								<p className="text-base leading-relaxed text-warm-grey whitespace-pre-wrap break-words">{content as string}</p>
							</InlinePlaceholder>
						);
						return (content as string)
							? <div className="p-3 rounded-lg min-h-[10rem]">{body}</div>
							: <DashedPlaceholder className="p-3 min-h-[10rem]">{body}</DashedPlaceholder>;
					})()}
					editContent={
						<textarea
							value={(content as string) || ""}
							onChange={(e) => setContent(e.target.value)}
							placeholder="What should people know?"
							rows={6}
							maxLength={5000}
							className="w-full text-base leading-relaxed text-warm-grey border border-ash-green rounded-lg p-3 focus:outline-none focus:ring-2 focus:ring-rich-brown/20 focus:border-rich-brown"
							autoFocus
						/>
					}
				/>
				)}

				{/* Updates: hosts post from "+ Add update"; the list renders on the server */}
				{/* No updates on a cancelled event (§5.9). */}
				{canEdit && isPublished && !event.cancelledAt && (
					composing
						? <EventUpdateComposer eventId={event.id} onDone={() => setComposing(false)} />
						: <div><AddChip onClick={() => setComposing(true)}>Add update</AddChip></div>
				)}
				<PostsList posts={updates} canModerate={canModerate} />

				{/* Location */}
				<InlineEditable
					canEdit={canEdit && isEditing}
					isEditing={editingField === "location"}
					onEditStart={() => setEditingField("location")}
					onCancel={() => setEditingField(null)}
					displayContent={
						<div className="space-y-3">
							<div className="rounded-xl border border-soft-grey p-4">
								<p className="text-xs font-semibold uppercase tracking-wider text-misty-forest mb-1">Location</p>
								<InlinePlaceholder value={locationDisplay as string | null} placeholder={canEdit ? "Add a location" : "TBD"}>
									<p className="text-lg font-medium text-rich-brown">{locationDisplay as string}</p>
								</InlinePlaceholder>
							</div>
							{(latValue as number | null) != null && (lngValue as number | null) != null && (
								<EventMap latitude={(latValue as number)!} longitude={(lngValue as number)!} title={event.title || undefined} />
							)}
							{(latValue as number | null) == null && (lngValue as number | null) == null &&
								(locationDisplay as string | null) &&
								canEdit && (
								<p className="text-sm text-misty-forest">
									Add a map location by editing this event and picking a place from search.
								</p>
							)}
						</div>
					}
					editContent={
						<LocationField
							location={(locationDisplay as string | null) ?? ""}
							latitude={latValue as number | null}
							longitude={lngValue as number | null}
							onChange={({ location, latitude, longitude }) => {
								setLocationDisplay(location || null);
								setLat(latitude);
								setLng(longitude);
							}}
							autoFocus
							interactiveByDefault
						/>
					}
				/>

				<EventCapacityField
					initial={event.capacity ?? null}
					canEdit={canEdit && isEditing}
					isEditing={editingField === "capacity"}
					onEditStart={() => setEditingField("capacity")}
					onCancel={() => setEditingField(null)}
				/>

				{isCancelled && (
					<div className="rounded-xl border border-novel-red/40 bg-novel-red/10 p-4 text-sm text-novel-red">
						This event was cancelled.
					</div>
				)}

				{/* RSVP section: counts while not cancelled (an ended event keeps them), the form while open */}
				{isPublished && !isCancelled && (
					<div className="space-y-4">
						{rsvpCounts && <RsvpCounts counts={rsvpCounts} />}
						{rsvpOpen && (
						<RsvpForm
							// "Not you?" clears the cookie; the new key remounts a blank form.
							key={viewerRsvp?.member?.id ?? viewerRsvp?.email ?? "new"}
							eventId={event.id}
							viewerRsvp={viewerRsvp}
							spotsLeft={rsvpCounts?.spotsLeft}
						/>
						)}
					</div>
				)}

				{/* Tags */}
				<TagsField
					value={tags as string[]}
					onChange={(newTags) => setTags(newTags)}
					isOwner={canEdit}
					isEditing={isEditing}
					editingField={editingField}
					onEditStart={() => setEditingField("tags")}
					onCancel={() => setEditingField(null)}
				/>

				{/* A cancelled event takes no invites (§5.9). */}
				{canModerate && !event.cancelledAt && (event.contentVisibility === "INVITE_ONLY" || invites.length > 0) && (
					<EventInvites eventId={event.id} invites={invites} canEdit={canEdit} isDraft={isDraft} />
				)}

				{/* Attendee list (owner only) */}
				{rsvps && <AttendeeList rsvps={rsvps} />}

				<EventFooterActions
					event={event}
					canEdit={canEdit}
					canModerate={canModerate}
					rsvpOpen={rsvpOpen}
					mustCancelBeforeDelete={mustCancelBeforeDelete}
					cancelAudience={cancelAudience}
					isEditing={isEditing}
					setIsEditing={setIsEditing}
				/>
			</PostContentArea>
		</>
	);
}

export function EventPageClient({
	event,
	comments,
	canEdit,
	canModerate,
	canPlace,
	mayPublishHere,
	isLoggedIn,
	viewerRsvp,
	rsvpCounts,
	rsvps,
	commentVoices,
	postedOn,
	hosts,
	invites,
	openState,
	cancelAudience,
	updates,
}: EventPageClientProps) {
	const { run: saveEvent } = useAction(updateEventAction);
	const [back, setBack] = useState({ href: EVENTS, label: "Back to Events" });
	useEffect(() => { setBack(getBackToCollection(EVENTS)); }, []);

	const isDraft = event.status === "DRAFT";
	const isPublished = event.status === "PUBLISHED";

	return (
		<PostPageShell breadcrumb={<Breadcrumb href={back.href} label={back.label} />}>
			<ContentCard>
				<InlineEditSession
					resource={event as unknown as Record<string, unknown>}
					onSave={async ({ fields }: SavePayload) => {
						const sent = fields as EventUpdateData;
						const data = { ...sent, ...draftVisibilityField(event, sent.contentVisibility, postedOn) };
						const result = await saveEvent({ id: event.id, data });
						if (!result.ok) throw new Error(result.message);
					}}
					canEdit={canEdit}
					publishable={canEdit && isDraft}
					// The same rule the server enforces on publish, so the button never offers a publish it would refuse.
					canPublish={(current) => mayPublishHere && validateEventPublishable(current as EventPublishCheck).valid}
					publishHint={mayPublishHere
						? "Add a name, a description, a time zone, and a future date to publish"
						: publishRefusedHint(event.page?.name ?? "this page")}
				>
					<EventPageContent
						event={event}
						canEdit={canEdit}
						canModerate={canModerate}
						canPlace={canPlace}
						isLoggedIn={isLoggedIn}
						viewerRsvp={viewerRsvp}
						rsvpCounts={rsvpCounts}
						rsvps={rsvps}
						postedOn={postedOn}
						hosts={hosts}
						invites={invites}
						openState={openState}
						cancelAudience={cancelAudience}
						updates={updates}
					/>
				</InlineEditSession>
			</ContentCard>

			{/* Comments live below the event, in their own card. Published events only. */}
			{isPublished && (
				<CommentSection
					target={{ kind: "event", id: event.id }}
					comments={comments}
					ownerUserId={event.userId}
					ownerPageId={event.pageId}
					isContentOwner={canModerate}
					isLoggedIn={isLoggedIn}
					commentVoices={commentVoices}
				/>
			)}
		</PostPageShell>
	);
}
