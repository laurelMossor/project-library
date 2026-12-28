"use client";

import { TabbedPanel, type TabDef } from "@/lib/components/layout/TabbedPanel";
import { RailProfileTag } from "@/lib/components/profile/RailProfileTag";
import { CollectionCreateButton } from "@/lib/components/collection/CollectionCreateButton";
import { FilteredCollection } from "@/lib/components/collection/FilteredCollection";
import type { CardPageWithRole, CardUser } from "@/lib/types/card";
import type { MyEvents as MyEventLists } from "@/lib/types/event";
import { firstTabWithEvents, myEventTabs } from "@/lib/utils/my-events";

type Bucket = keyof MyEventLists;

const TAB_LABELS: Record<Bucket, string> = { hosting: "Hosting", invited: "Invited", going: "Going" };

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
	entity: CardUser | CardPageWithRole;
};

/** The profile's own events, in tabs. */
export function MyEvents({ events, guestTabs, profileKey, entity }: MyEventsProps) {
	const tabs: TabDef<Bucket>[] = myEventTabs(guestTabs).map((id) => ({ id, label: TAB_LABELS[id] }));
	const firstWithEvents = firstTabWithEvents(events, guestTabs);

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
			defaultTop={firstWithEvents}
			collapseLeftOnMobile
			fitContent
			getCount={(_left, top) => events[top].length}
			renderLeftTab={() => <RailProfileTag entity={entity} />}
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
