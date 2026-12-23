"use client";

import { useMemo, useState } from "react";
import { ProfileTag } from "@/lib/components/profile/ProfileTag";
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
	canEdit: boolean;
};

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

export function EventHosts({ eventId, hosts, canEdit }: Props) {
	const { currentUser } = useActiveProfile();
	const { run: addHost, pending: adding, error: addError } = useAction(addEventHostAction);
	const { run: removeHost, pending: removing, error: removeError } = useAction(removeEventHostAction);
	const [addingOpen, setAddingOpen] = useState(false);

	const excludeKeys = useMemo(() => {
		const keys = hosts.hosts.map((h) => identityKey({ type: "user", id: h.userId }));
		if (hosts.postedAs.type === "USER") keys.push(identityKey({ type: "user", id: hosts.postedAs.id }));
		return new Set(keys);
	}, [hosts]);

	async function onAdd(user: CardUser) {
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
				onClick={() => void removeHost({ eventId, userId })}
				className="relative z-10 shrink-0 text-xs text-dusty-grey hover:text-novel-red transition-colors cursor-pointer"
			>
				{currentUser?.id === userId ? "Remove me as a host" : "Remove"}
			</button>
		);
	}

	return (
		<div className="rounded-xl border border-soft-grey p-4 space-y-3">
			<p className="text-xs font-semibold uppercase tracking-wider text-misty-forest">Hosts</p>
			<ul className="space-y-2">
				<li>
					<ProfileTag
						entity={postedAsEntity(hosts.postedAs)}
						size="sm"
						badge={hosts.postedAs.type === "PAGE" ? "Page" : undefined}
						actions={hosts.postedAs.type === "USER" ? removeButton(hosts.postedAs.id) : undefined}
					/>
				</li>
				{hosts.hosts.map((h) => (
					<li key={h.userId}>
						<ProfileTag entity={h.user} size="sm" actions={removeButton(h.userId)} />
					</li>
				))}
			</ul>
			{canEdit && (
				addingOpen ? (
					<div className="space-y-2">
						<ProfileSearchDropdown
							type="user"
							placeholder="Search by name or handle..."
							excludeKeys={excludeKeys}
							onSelect={(result) => void onAdd(searchResultUser(result))}
							disabled={adding}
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
						Add a host
					</button>
				)
			)}
			{error && <p className="text-xs text-novel-red">{error}</p>}
		</div>
	);
}
