"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ProfileTag } from "@/lib/components/profile/ProfileTag";
import { rowActionClass } from "@/lib/components/profile/ActionButtons";
import { AddChip } from "@/lib/components/ui/AddChip";
import { PUBLIC_PROFILE } from "@/lib/const/routes";
import { ProfileSearchDropdown } from "@/lib/components/search/ProfileSearchDropdown";
import { addEventHostAction, removeEventHostAction } from "@/lib/actions/event";
import { useAction } from "@/lib/hooks/useAction";
import { useActiveProfile } from "@/lib/contexts/ActiveProfileContext";
import { identityKey } from "@/lib/const/messaging";
import { searchResultUser } from "@/lib/types/search";
import type { CardEntity, CardUser } from "@/lib/types/card";
import type { EventHostList } from "@/lib/types/event";

type Props = {
	eventId: string;
	hosts: EventHostList;
	/** Add and remove controls. The event page passes this only in edit mode. */
	canEdit: boolean;
	/** The page the event sits on, shown as "› page" after the posted-as host. */
	placedIn?: { handle: string; name: string } | null;
	/** Drafts show the posting identity in the Posting as picker, so the row skips it. */
	hidePostedAs?: boolean;
	/** For the note under the add box: a new host sees the event even while it's a draft, or on a tier they couldn't otherwise open. */
	isDraft?: boolean;
	/** The tier's label when strangers see only its locked stub (Followers only, Invite only); else null. */
	lockedTierLabel?: string | null;
};

/** What adding a host gives them, so the person adding knows before they pick (§5.4). */
export function hostAccessNote({ isDraft = false, lockedTierLabel = null }: { isDraft?: boolean; lockedTierLabel?: string | null }): string {
	const base = "Hosts can see and edit this event, invite people and post updates.";
	if (isDraft) return `${base} They'll see it even though it's a draft.`;
	if (lockedTierLabel) return `${base} They'll see it even though it's ${lockedTierLabel}.`;
	return base;
}

function postedAsEntity(postedAs: EventHostList["postedAs"]): CardEntity {
	if (postedAs.type === "PAGE") {
		return {
			id: postedAs.id,
			name: postedAs.name,
			handle: postedAs.handle,
			avatarImageId: postedAs.avatarImageId,
			avatarImage: postedAs.avatarImage,
		};
	}
	return {
		id: postedAs.id,
		handle: postedAs.handle,
		displayName: postedAs.name,
		avatarImageId: postedAs.avatarImageId,
		avatarImage: postedAs.avatarImage,
	};
}

/** The event's hosts, in the author's place under the time. */
export function EventHosts({ eventId, hosts, canEdit, placedIn = null, hidePostedAs = false, isDraft = false, lockedTierLabel = null }: Props) {
	const { currentUser } = useActiveProfile();
	const { run: addHost, pending: adding, error: addError, clearError: clearAddError } = useAction(addEventHostAction);
	const { run: removeHost, pending: removing, error: removeError, clearError: clearRemoveError } = useAction(removeEventHostAction);
	const [addingOpen, setAddingOpen] = useState(false);

	const excludeKeys = useMemo(() => {
		const keys = hosts.hosts.map((h) => identityKey({ type: "user", id: h.userId }));
		if (hosts.postedAs.type === "USER") keys.push(identityKey({ type: "user", id: hosts.postedAs.id }));
		return new Set(keys);
	}, [hosts]);

	// Only the latest action's message shows: an add clears an old remove refusal, and back.
	async function onAdd(user: CardUser) {
		clearRemoveError();
		const result = await addHost({ eventId, userId: user.id });
		if (result.ok) setAddingOpen(false);
	}

	const error = addError ?? removeError;

	function removeButton(userId: string) {
		if (!canEdit) return undefined;
		return (
			<button
				type="button"
				disabled={removing}
				onClick={() => { clearAddError(); void removeHost({ eventId, userId }); }}
				className={`relative z-10 shrink-0 ${rowActionClass("danger")}`}
			>
				{currentUser?.id === userId ? "Remove me as a host" : "Remove"}
			</button>
		);
	}

	if (hidePostedAs && hosts.hosts.length === 0 && !canEdit) return null;

	return (
		<div className="space-y-2">
			<ul className="flex flex-wrap items-center gap-x-4 gap-y-2">
				<li className="text-xs text-misty-forest">Hosted by</li>
				{!hidePostedAs && (
					<li>
						<ProfileTag
							entity={postedAsEntity(hosts.postedAs)}
							size="md"
							asLink
							badge={hosts.postedAs.type === "PAGE" ? "Page" : undefined}
							trailing={placedIn ? (
								<Link href={PUBLIC_PROFILE(placedIn.handle)} className="text-dusty-grey font-normal">
									{" › "}{placedIn.name}
								</Link>
							) : undefined}
							actions={hosts.postedAs.type === "USER" ? removeButton(hosts.postedAs.id) : undefined}
						/>
					</li>
				)}
				{hosts.hosts.map((h) => (
					<li key={h.userId}>
						<ProfileTag entity={h.user} size="md" asLink actions={removeButton(h.userId)} />
					</li>
				))}
				{canEdit && !addingOpen && (
					<li>
						<AddChip onClick={() => setAddingOpen(true)}>Add a host</AddChip>
					</li>
				)}
			</ul>
			{canEdit && addingOpen && (
				<div className="space-y-2">
						<ProfileSearchDropdown
							type="user"
							placeholder="Search by name or handle..."
							excludeKeys={excludeKeys}
							onSelect={(result) => void onAdd(searchResultUser(result))}
							disabled={adding}
						/>
						<p className="text-xs text-warm-grey">{hostAccessNote({ isDraft, lockedTierLabel })}</p>
						<button
							type="button"
							onClick={() => setAddingOpen(false)}
							className="text-xs text-dusty-grey hover:text-rich-brown transition-colors cursor-pointer"
						>
							Cancel
						</button>
					</div>
			)}
			{error && <p className="text-xs text-novel-red">{error}</p>}
		</div>
	);
}
