"use client";

import { ConnectionsPageView } from "./ConnectionsPageView";
import { CardEntity, isCardPage, getCardUserDisplayName } from "@/lib/types/card";
import type { ConnectionsData } from "@/lib/types/connections";

type ConnectionsPageClientProps = {
	/** The identity the server rendered the lists for. */
	entity: CardEntity;
	currentUserId: string;
	data: ConnectionsData;
	initialTab?: string;
};

export function ConnectionsPageClient({ entity, currentUserId, data, initialTab }: ConnectionsPageClientProps) {
	const isPage = isCardPage(entity);
	const displayName = isPage ? entity.name : getCardUserDisplayName(entity);

	return (
		<>
			<div className="mb-6">
				<h1 className="text-2xl font-bold">
					{displayName}&apos;s Connections
				</h1>
			</div>
			<ConnectionsPageView
				key={entity.id}
				entity={entity}
				currentUserId={currentUserId}
				data={data}
				initialTab={initialTab}
			/>
		</>
	);
}
