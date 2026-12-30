import { Suspense } from "react";
import Link from "next/link";
import { PageLayout } from "@/lib/components/layout/PageLayout";
import { HeadingTitle } from "@/lib/components/text/HeadingTitle";
import { CollectionCreateButton } from "@/lib/components/collection/CollectionCreateButton";
import { Collection } from "@/lib/components/collection/Collection";
import { loadCollectionPage } from "@/lib/utils/server/collection";
import { parseFilterParams } from "@/lib/utils/collection-filters";
import { MyEvents } from "@/lib/components/event/MyEvents";
import { getViewerContext, profileRef } from "@/lib/utils/server/visibility";
import { getActingIdentity } from "@/lib/utils/server/session";
import { getMyEvents } from "@/lib/utils/server/event";
import { EVENTS, LOGIN_WITH_CALLBACK } from "@/lib/const/routes";
import { firstTabWithEvents } from "@/lib/utils/my-events";

export const metadata = { title: "Events" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function EventsPage({ searchParams }: Props) {
	// The rail's identity comes from this render too, so it always matches the lists beside it.
	const [viewer, identity, params] = await Promise.all([getViewerContext(), getActingIdentity(), searchParams]);
	const profile = profileRef(viewer);
	const [mine, explore] = await Promise.all([
		profile ? getMyEvents(viewer) : null,
		loadCollectionPage({ type: "EXPLORE" }, viewer, parseFilterParams(params, "event")),
	]);
	const entity = identity.activePage ?? identity.currentUser;
	const hasMine = !!mine && firstTabWithEvents(mine, !viewer.actingPageId) !== null;

	return (
		<PageLayout>
			<div className="max-w-6xl mx-auto w-full">
				<div className="flex items-center justify-between gap-4 mb-6">
					<HeadingTitle title="Events" />
					{/* With no events yet, the card below carries the Create button. */}
					{hasMine && <CollectionCreateButton />}
				</div>

				<section className="mb-12">
					<h2 className="text-xs font-semibold uppercase tracking-wider text-misty-forest mb-3">My events</h2>
					{mine && profile && entity ? (
						<MyEvents
							events={mine}
							guestTabs={!viewer.actingPageId}
							profileKey={`${profile.type}:${profile.id}`}
							entity={entity}
						/>
					) : (
						<p className="text-sm text-warm-grey">
							<Link href={LOGIN_WITH_CALLBACK(EVENTS)} className="text-rich-brown underline">Log in</Link>
							{" "}to see events you&apos;re hosting, invited to, or going to.
						</p>
					)}
				</section>

				<section className="border-t pt-8">
					<Suspense>
						<Collection
							fixedType="event"
							data={explore.data}
							unavailableMessage={explore.unavailableMessage}
							headerAction={<h2 className="text-2xl font-bold">Find events</h2>}
							searchPlaceholder="Search events..."
						/>
					</Suspense>
				</section>
			</div>
		</PageLayout>
	);
}
