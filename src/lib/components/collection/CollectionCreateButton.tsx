"use client";

import { useState } from "react";
import { PlusSignIcon } from "@/lib/components/icons/icons";
import { NewItemModal, type NewItemTarget } from "@/lib/components/nav-bar/NewItemModal";
import { TransparentCTAButton } from "./CreationCTA";

/**
 * "+ Create": opens the New Post / New Event modal, aimed at `target`'s collection.
 * With no target it starts in the profile you're on.
 */
export function CollectionCreateButton({ target }: { target?: NewItemTarget }) {
	const [open, setOpen] = useState(false);
	return (
		<>
			<TransparentCTAButton label="Create" icon={<PlusSignIcon className="w-4 h-4" />} onClick={() => setOpen(true)} className="pr-4" />
			{open && <NewItemModal target={target} onClose={() => setOpen(false)} />}
		</>
	);
}
