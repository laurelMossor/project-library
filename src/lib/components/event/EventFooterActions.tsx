"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { DeleteConfirmButton } from "@/lib/components/ui/DeleteConfirmButton";
import { ConfirmModal } from "@/lib/components/ui/ConfirmModal";
import { PencilIcon } from "@/lib/components/icons/icons";
import { cancelEventAction, deleteEventAction } from "@/lib/actions/event";
import { useAction } from "@/lib/hooks/useAction";
import { useInlineEditSession } from "@/lib/hooks/useInlineEditSession";
import { getBackToCollection } from "@/lib/hooks/useFilterParams";
import { EVENTS } from "@/lib/const/routes";
import type { EventItem } from "@/lib/types/event";

type Props = {
	event: Pick<EventItem, "id" | "title" | "status" | "cancelledAt">;
	canEdit: boolean;
	canModerate: boolean;
	/** Open (`eventOpenState`): only then can it be cancelled. */
	rsvpOpen: boolean;
	/** People are coming, so Delete waits for Cancel (`needsCancelBeforeDelete`). */
	mustCancelBeforeDelete: boolean;
	/** How many people a cancellation would tell; null when the viewer can't cancel. */
	cancelAudience: number | null;
	isEditing: boolean;
	setIsEditing: (editing: boolean) => void;
};

/** The event's Cancel, Delete, Edit and Done controls, and the cancel confirmation. */
export function EventFooterActions({
	event,
	canEdit,
	canModerate,
	rsvpOpen,
	mustCancelBeforeDelete,
	cancelAudience,
	isEditing,
	setIsEditing,
}: Props) {
	const router = useRouter();
	const editSession = useInlineEditSession();
	const { run: removeEvent } = useAction(deleteEventAction);
	const { run: cancel, pending: cancelling, error: cancelError } = useAction(cancelEventAction);
	const [cancelOpen, setCancelOpen] = useState(false);
	const isPublished = event.status === "PUBLISHED";
	const isCancelled = Boolean(event.cancelledAt);

	return (
		<>
		{(canEdit || canModerate) && (
			<div className="flex flex-wrap gap-3 items-center pt-4 border-t border-soft-grey">
				{canModerate && rsvpOpen && (
					<button
						type="button"
						onClick={() => setCancelOpen(true)}
						className="rounded border border-novel-red px-4 py-2 text-sm font-medium text-novel-red transition hover:bg-novel-red/10"
					>
						Cancel event
					</button>
				)}
				{canModerate && !mustCancelBeforeDelete && (
					<DeleteConfirmButton
						label="Delete Event"
						itemTitle={event.title || "Untitled Event"}
						onDelete={async () => {
							const result = await removeEvent({ id: event.id });
							if (result.ok) router.push(getBackToCollection(EVENTS).href);
							else if (result.error !== "unauthorized") throw new Error(result.message);
						}}
					/>
				)}
				{canEdit && isPublished && !isCancelled && !isEditing && (
					<button
						type="button"
						onClick={() => setIsEditing(true)}
						className="flex items-center gap-1.5 text-sm font-medium text-misty-forest hover:text-rich-brown transition-colors cursor-pointer"
					>
						<PencilIcon className="w-3.5 h-3.5" />
						Edit
					</button>
				)}
				{canEdit && isPublished && isEditing && (
					<button
						type="button"
						onClick={async () => {
							// saveAll() early-returns when nothing is dirty, and it counts
							// pending cover files — so a cover-only edit still gets saved.
							await editSession?.saveAll();
							setIsEditing(false);
						}}
						className="text-sm font-medium text-moss-green hover:text-rich-brown transition-colors cursor-pointer"
					>
						Done
					</button>
				)}
			</div>
		)}
		{cancelOpen && (
			<ConfirmModal
				title={`Cancel ${event.title || "this event"}?`}
				confirmLabel="Cancel event"
				cancelLabel="Nevermind"
				busy={cancelling}
				error={cancelError}
				onConfirm={async () => {
					const result = await cancel({ id: event.id });
					if (result.ok) {
						setCancelOpen(false);
						// A cancelled event can't be edited: drop any open edits and the save bar.
						editSession?.cancelAll();
						setIsEditing(false);
					}
				}}
				onClose={() => setCancelOpen(false)}
			>
				<p>
					{!cancelAudience
						? "Nobody has RSVPed yet. This can't be undone."
						: cancelAudience === 1
							? "1 person will be told. This can't be undone."
							: `${cancelAudience} people will be told. This can't be undone.`}
				</p>
			</ConfirmModal>
		)}
		</>
	);
}
