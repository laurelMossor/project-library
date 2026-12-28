"use client";

import { ConnectionsPageView } from "./ConnectionsPageView";
import { ProfileSectionHeader } from "@/lib/components/layout/ProfileSectionHeader";
import type { CardPageWithRole, CardUser } from "@/lib/types/card";
import type { ConnectionsData } from "@/lib/types/connections";

type ConnectionsPageClientProps = {
	/** The identity the server rendered the lists for. */
	entity: CardUser | CardPageWithRole;
	currentUserId: string;
	data: ConnectionsData;
	initialTab?: string;
};

export function ConnectionsPageClient({ entity, currentUserId, data, initialTab }: ConnectionsPageClientProps) {
	return (
		<>
			<ProfileSectionHeader title="Connections" entity={entity} />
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
