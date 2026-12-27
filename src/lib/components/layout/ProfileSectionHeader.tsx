"use client";

import type { CardEntity } from "@/lib/types/card";
import { resolveCardIdentity } from "@/lib/types/card";
import { useActiveProfile } from "@/lib/contexts/ActiveProfileContext";
import { ProfilePicture } from "@/lib/components/profile/ProfilePicture";

type ProfileSectionHeaderProps = {
	/** The section: "Messages", "Connections". */
	title: string;
	/** Whose section this is. Defaults to the profile you're on. */
	entity?: CardEntity;
};

/** Page heading for a section that belongs to one profile: (avatar) Alice Example Messages. */
export function ProfileSectionHeader({ title, entity }: ProfileSectionHeaderProps) {
	const { activeEntity } = useActiveProfile();
	const owner = entity ?? activeEntity;
	if (!owner) return <h1 className="text-3xl font-bold mb-6">{title}</h1>;

	const { name } = resolveCardIdentity(owner);
	return (
		<div className="flex items-center gap-3 mb-6 min-w-0">
			<ProfilePicture entity={owner} size="md" asLink={false} />
			<h1 className="min-w-0 text-2xl sm:text-3xl leading-tight">
				<span className="text-misty-forest">{name}</span>{" "}
				<span className="font-bold text-rich-brown">{title}</span>
			</h1>
		</div>
	);
}
