"use client";

import { useEffect, useState } from "react";
import { CardEntity } from "@/lib/types/card";
import { ProfileTag } from "./ProfileTag";
import { DropdownShell } from "./DropdownShell";
import { useActiveProfile } from "@/lib/contexts/ActiveProfileContext";
import { formatRole } from "@/lib/const/roles";
import type { SwitchProfileContent } from "@/lib/actions/session";

export type DropdownProfileSelectorProps = {
	label?: string;
	/** Shown as a circled question mark on the label line. */
	hint?: string;
	/** The voice shown as selected (a page id, or null for personal). Defaults to the active profile. */
	value?: string | null;
	/**
	 * A draft whose author changes with the pick. The switch and the new author are one request.
	 */
	content?: SwitchProfileContent;
	/** Why a profile can't be picked here (it can't see this content), or null when it can. */
	unavailableReason?: (pageId: string | null) => string | null;
};

/**
 * Pick who you are speaking as. Picking a profile switches you to it, through the same
 * `switchProfile` as the nav, so the nav changes with it: you look and speak as one profile.
 * A profile that can't see the content is greyed out with its reason.
 */
export function DropdownProfileSelector({ label, hint, value, content, unavailableReason }: DropdownProfileSelectorProps) {
	const { activeEntity, currentUser, pages, fetchPages, activePageId, switchProfile, loading, error } = useActiveProfile();
	const selectedPageId = value !== undefined ? value : activePageId;
	const [open, setOpen] = useState(false);
	const optionCount = (currentUser ? 1 : 0) + pages.length;

	// Pre-load pages on mount so the dropdown is ready and the active role badge is available
	// eslint-disable-next-line react-hooks/exhaustive-deps
	useEffect(() => { fetchPages(); }, []);

	// Prefer already-resolved activeEntity when showing the active page, otherwise look up in pages
	const selectedEntity: CardEntity | null =
		selectedPageId === null
			? currentUser
			: selectedPageId === activePageId
				? activeEntity
				: pages.find((p) => p.id === selectedPageId) ?? null;

	function select(pageId: string | null) {
		if (loading || unavailableReason?.(pageId)) return;
		setOpen(false);
		if (pageId === selectedPageId && pageId === activePageId) return;
		void switchProfile(pageId, content ? { content } : undefined);
	}

	if (pages.length === 0) return null;

	const trigger = (
		<div className={loading ? "opacity-50" : undefined}>
			{selectedEntity ? (
				<ProfileTag entity={selectedEntity} size="sm" asLink={false} className="w-full" />
			) : (
				<span className="text-sm text-dusty-grey">Loading...</span>
			)}
		</div>
	);

	return (
		<div>
			<DropdownShell
				label={label}
				hint={hint}
				optionCount={optionCount}
				open={open}
				onOpenChange={setOpen}
				trigger={trigger}
			>
				{currentUser && (
					<Option selected={selectedPageId === null} reason={unavailableReason?.(null) ?? null} onClick={() => select(null)}>
						<ProfileTag entity={currentUser} size="sm" asLink={false} className="w-full" />
					</Option>
				)}
				{pages.map((page) => (
					<Option
						key={page.id}
						selected={selectedPageId === page.id}
						reason={unavailableReason?.(page.id) ?? null}
						onClick={() => select(page.id)}
					>
						<ProfileTag entity={page} size="sm" asLink={false} badge={formatRole(page.role)} className="w-full" />
					</Option>
				))}
			</DropdownShell>
			{error && <p className="pt-1 text-xs text-novel-red">{error}</p>}
		</div>
	);
}

type OptionProps = {
	selected: boolean;
	/** Set when this profile can't be picked; shown under it. */
	reason: string | null;
	onClick: () => void;
	children: React.ReactNode;
};

function Option({ selected, reason, onClick, children }: OptionProps) {
	const disabled = reason !== null;
	return (
		<div
			role="option"
			aria-selected={selected}
			aria-disabled={disabled || undefined}
			onClick={disabled ? undefined : onClick}
			className={`px-1 py-1 ${disabled ? "cursor-not-allowed" : "cursor-pointer"} ${selected ? "bg-soft-grey/20" : disabled ? "" : "hover:bg-soft-grey/10"}`}
		>
			<div className={disabled ? "opacity-40" : undefined}>{children}</div>
			{reason && <p className="px-1 pt-0.5 text-xs text-dusty-grey">{reason}</p>}
		</div>
	);
}
