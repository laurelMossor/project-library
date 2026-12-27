"use client";

import { useMemo, useState } from "react";
import { ProfileTag } from "@/lib/components/profile/ProfileTag";
import { ProfileSearchDropdown } from "@/lib/components/search/ProfileSearchDropdown";
import { inviteToEventAction, removeEventInviteAction } from "@/lib/actions/event";
import { useAction } from "@/lib/hooks/useAction";
import { identityKey } from "@/lib/const/messaging";
import { searchResultUser } from "@/lib/types/search";
import { validateEmail } from "@/lib/validations";
import type { EventInviteItem } from "@/lib/types/event";

type Props = {
	eventId: string;
	invites: EventInviteItem[];
	canEdit: boolean;
	/** Nothing is sent on a draft: invites wait for publish (§5.7). */
	isDraft: boolean;
};

export function EventInvites({ eventId, invites, canEdit, isDraft }: Props) {
	const { run: invite, pending: inviting, error: inviteError } = useAction(inviteToEventAction);
	const { run: remove, pending: removing, error: removeError } = useAction(removeEventInviteAction);
	const [addingOpen, setAddingOpen] = useState(false);

	const excludeKeys = useMemo(
		() => new Set(invites.flatMap((row) => (row.user ? [identityKey({ type: "user", id: row.user.id })] : []))),
		[invites],
	);

	async function onPickUser(userId: string) {
		const result = await invite({ eventId, userId });
		if (result.ok) setAddingOpen(false);
	}

	async function onInviteEmail(query: string) {
		if (!validateEmail(query.trim())) return;
		const result = await invite({ eventId, email: query.trim() });
		if (result.ok) setAddingOpen(false);
	}

	const error = inviteError ?? removeError;

	return (
		<div className="rounded-xl border border-soft-grey p-4 space-y-3">
			<p className="text-xs font-semibold uppercase tracking-wider text-misty-forest">Invited</p>
			{isDraft && <p className="text-sm text-dusty-grey">Invites go out when you publish.</p>}
			{invites.length === 0 ? (
				<p className="text-sm text-dusty-grey">Invite people by profile or email. Each one gets a link that opens the event.</p>
			) : (
				<ul className="space-y-2">
					{invites.map((row) => (
						<li key={row.id} className="flex items-center justify-between gap-2">
							{row.user ? (
								<ProfileTag entity={row.user} size="sm" />
							) : (
								<span className="text-sm text-rich-brown">{row.email}</span>
							)}
							{canEdit && (
								<button
									type="button"
									disabled={removing}
									onClick={() => void remove({ eventId, inviteId: row.id })}
									className="text-xs text-dusty-grey hover:text-novel-red transition-colors cursor-pointer"
								>
									Remove
								</button>
							)}
						</li>
					))}
				</ul>
			)}
			{canEdit && (
				addingOpen ? (
					<div className="space-y-2">
						<ProfileSearchDropdown
							type="user"
							placeholder="Search by name, handle, or email..."
							excludeKeys={excludeKeys}
							onSelect={(result) => void onPickUser(searchResultUser(result).id)}
							disabled={inviting}
							extraOption={{
								label: "Invite this email",
								onSelect: (query) => void onInviteEmail(query),
							}}
						/>
						<button
							type="button"
							onClick={() => setAddingOpen(false)}
							className="text-xs text-dusty-grey hover:text-rich-brown transition-colors cursor-pointer"
						>
							Cancel
						</button>
					</div>
				) : (
					<button
						type="button"
						onClick={() => setAddingOpen(true)}
						className="text-xs px-4 py-1.5 rounded border border-soft-grey/60 text-dusty-grey hover:border-misty-forest hover:text-misty-forest transition-colors cursor-pointer"
					>
						Invite
					</button>
				)
			)}
			{error && <p className="text-xs text-novel-red">{error}</p>}
		</div>
	);
}
