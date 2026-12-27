"use client";

import { TabbedPanel, type TabDef } from "@/lib/components/layout/TabbedPanel";
import { RailProfileTag } from "@/lib/components/profile/RailProfileTag";
import { CollectionCreateButton } from "@/lib/components/collection/CollectionCreateButton";
import { FilteredCollection } from "@/lib/components/collection/FilteredCollection";
import type { CardEntity } from "@/lib/types/card";
import type { MyEvents as MyEventLists } from "@/lib/types/event";

type Bucket = keyof MyEventLists;

const HOSTING_TAB: TabDef<Bucket> = { id: "hosting", label: "Hosting" };
const GUEST_TABS: TabDef<Bucket>[] = [{ id: "invited", label: "Invited" }, { id: "going", label: "Going" }];

const EMPTY_TAB_COPY: Record<Bucket, string> = {
	hosting: "You're not hosting anything coming up.",
	invited: "No invitations right now.",
	going: "You haven't RSVP'd to anything coming up.",
};

type MyEventsProps = {
	events: MyEventLists;
	/** Invited and Going. False while acting as a page, which is never a guest. */
	guestTabs: boolean;
	/** Whose lists these are; a new profile starts on its own first tab. */
	profileKey: string;
	/** Who the lists belong to, from the same server render as the lists, so the rail always matches them. */
	entity: CardEntity;
	role: string | null;
};

/** The profile's own events, in tabs. */
export function MyEvents({ events, guestTabs, profileKey, entity, role }: MyEventsProps) {
	const tabs = guestTabs ? [HOSTING_TAB, ...GUEST_TABS] : [HOSTING_TAB];
	const firstWithEvents = tabs.find((tab) => events[tab.id].length > 0);

	if (!firstWithEvents) {
		return (
			<div className="rounded-xl border border-soft-grey bg-grey-white shadow-glow px-6 py-10 text-center">
				<p className="text-lg font-semibold text-rich-brown mb-5">Find or create an event!</p>
				<div className="flex justify-center">
					<CollectionCreateButton />
				</div>
			</div>
		);
	}

	return (
		<TabbedPanel<Bucket, string>
			key={profileKey}
			topTabs={tabs}
			leftTabs={[{ id: profileKey, label: "Me" }]}
			defaultTop={firstWithEvents.id}
			collapseLeftOnMobile
			fitContent
			getCount={(_left, top) => events[top].length}
			renderLeftTab={() => <RailProfileTag entity={entity} role={role} />}
			renderContent={(_left, top) =>
				events[top].length === 0 ? (
					<p className="px-6 py-10 text-sm text-dusty-grey text-center">{EMPTY_TAB_COPY[top]}</p>
				) : (
					<div className="p-4">
						<FilteredCollection items={events[top]} view="grid" />
					</div>
				)
			}
		/>
	);
}
