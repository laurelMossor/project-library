"use client";

/**
 * MOCK — /events home (ticket: "Events have no home"). Throwaway; not the build.
 * Uses real seed events (dates shifted into the future) and the real collection components,
 * so what you see is what the reused pieces actually look like. My events buckets are faked.
 */

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { fetchEvents } from "@/lib/utils/event-client";
import type { EventItem } from "@/lib/types/event";
import type { CardUser, CardPageWithRole } from "@/lib/types/card";
import { EVENT_DETAIL, LOGIN } from "@/lib/const/routes";
import { formatEventWhen } from "@/lib/utils/event-time";
import { contentIdentity } from "@/lib/utils/content-identity";
import { useActiveProfile } from "@/lib/contexts/ActiveProfileContext";
import { useFilter } from "@/lib/hooks/useFilter";
import { usePagination } from "@/lib/hooks/usePagination";
import { PageLayout } from "@/lib/components/layout/PageLayout";
import { HeadingTitle } from "@/lib/components/text/HeadingTitle";
import { TabbedPanel } from "@/lib/components/layout/TabbedPanel";
import { ProfileTag } from "@/lib/components/profile/ProfileTag";
import { ProfilePicture } from "@/lib/components/profile/ProfilePicture";
import { TransparentCTAButton } from "@/lib/components/collection/CreationCTA";
import { NewItemModal } from "@/lib/components/nav-bar/NewItemModal";
import { CollectionCard } from "@/lib/components/collection/CollectionCard";
import { FilteredCollection } from "@/lib/components/collection/FilteredCollection";
import { PaginationControls } from "@/lib/components/collection/PaginationControls";
import { ViewToggle, ViewToggleButton } from "@/lib/components/filter-sort/ViewToggle";
import { SearchBar } from "@/lib/components/search/SearchBar";
import { TagInputField } from "@/lib/components/inline-editable/TagInputField";
import { PlusSignIcon } from "@/lib/components/icons/icons";

type Bucket = "hosting" | "invited" | "going";
type MineEntry = { event: EventItem; note?: string };
type MockState = "some" | "empty" | "signedOut";
type MineStyle = "rows" | "cards";

const BUCKET_TABS = [
	{ id: "hosting", label: "Hosting" },
	{ id: "invited", label: "Invited" },
	{ id: "going", label: "Going" },
] as const;

const EMPTY_TAB_COPY: Record<Bucket, string> = {
	hosting: "You're not hosting anything coming up.",
	invited: "No invitations right now.",
	going: "You haven't RSVP'd to anything coming up.",
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** Seed events are all past; slide each to a future day (keeping its time of day) so nothing renders faded. */
function shiftIntoFuture(events: EventItem[]): EventItem[] {
	const today = new Date();
	today.setHours(0, 0, 0, 0);
	return events.map((ev, i) => {
		const start = new Date(ev.eventDateTime);
		const target = new Date(today.getTime() + (i * 3 + 2) * DAY_MS);
		target.setHours(start.getHours(), start.getMinutes());
		const delta = target.getTime() - start.getTime();
		return {
			...ev,
			eventDateTime: target,
			eventEndDateTime: ev.eventEndDateTime ? new Date(new Date(ev.eventEndDateTime).getTime() + delta) : null,
		};
	});
}

// ─── The one new component: a glanceable agenda row ─────────────────────────

function DateTile({ date, timezone }: { date: Date; timezone?: string }) {
	const month = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: timezone }).format(date);
	const day = new Intl.DateTimeFormat("en-US", { day: "numeric", timeZone: timezone }).format(date);
	return (
		<div className="w-14 shrink-0 rounded border border-soft-grey bg-ash-green/40 text-center py-1.5">
			<div className="text-[10px] font-semibold uppercase tracking-wider text-misty-forest">{month}</div>
			<div className="text-xl font-bold leading-none text-rich-brown">{day}</div>
		</div>
	);
}

function AgendaRow({ event, note }: MineEntry) {
	const tz = event.eventTimezone ?? undefined;
	const start = new Date(event.eventDateTime);
	const { voice } = contentIdentity(event);
	return (
		<Link
			href={EVENT_DETAIL(event.id)}
			className="flex items-center gap-4 px-4 py-3 no-underline hover:bg-ash-green/30 transition-colors"
		>
			<DateTile date={start} timezone={tz} />
			<div className="flex-1 min-w-0">
				<p className="font-semibold text-rich-brown truncate">{event.title}</p>
				<p className="text-sm text-warm-grey truncate">
					{tz ? formatEventWhen(event.eventDateTime, event.eventEndDateTime, tz) : start.toLocaleString()}
					<span className="text-dusty-grey"> · {event.location}</span>
				</p>
			</div>
			{note && (
				<span className="shrink-0 text-xs font-medium uppercase tracking-wide text-dusty-grey border border-dusty-grey rounded px-1.5 py-0.5">
					{note}
				</span>
			)}
			<ProfilePicture entity={voice} size="sm" asLink={false} />
		</Link>
	);
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function EventsHomeMock() {
	const { activeEntity } = useActiveProfile();
	const [events, setEvents] = useState<EventItem[]>([]);
	const [loading, setLoading] = useState(true);
	const [search, setSearch] = useState("");
	const [mockState, setMockState] = useState<MockState>("some");
	const [mineStyle, setMineStyle] = useState<MineStyle>("rows");
	const [createOpen, setCreateOpen] = useState(false);

	useEffect(() => {
		fetchEvents()
			.then((evs) => setEvents(shiftIntoFuture(evs)))
			.finally(() => setLoading(false));
	}, []);

	// Fake buckets from real events. In the build these come from the server for the active profile.
	const mine: Record<Bucket, MineEntry[]> = useMemo(() => {
		if (mockState !== "some" || events.length < 4) return { hosting: [], invited: [], going: [] };
		return {
			hosting: [
				{ event: { ...events[0], status: "DRAFT" }, note: "Draft" },
				{ event: events[1] },
			],
			invited: [{ event: events[2] }],
			going: [{ event: events[3], note: "Maybe" }, ...(events[4] ? [{ event: events[4] }] : [])],
		};
	}, [events, mockState]);

	const firstNonEmpty = BUCKET_TABS.find((t) => mine[t.id].length > 0)?.id ?? "hosting";

	// Browse collection: events only, so the type filter is fixed and its chips are gone.
	const searched = useMemo(() => {
		const q = search.trim().toLowerCase();
		if (!q) return events;
		return events.filter((e) => `${e.title} ${e.content} ${e.tags.join(" ")}`.toLowerCase().includes(q));
	}, [events, search]);
	const { filteredItems, view, setView, selectedTags, setSelectedTags } = useFilter(searched, { collectionType: "event" });
	const { paginatedItems, currentPage, totalPages, nextPage, previousPage } = usePagination(filteredItems, 12);
	const hasLocationData = events.some((e) => e.latitude !== null && e.longitude !== null);

	const createButton = (
		<TransparentCTAButton label="Create" icon={<PlusSignIcon className="w-4 h-4" />} onClick={() => setCreateOpen(true)} className="pr-4" />
	);

	return (
		<PageLayout>
			{/* Mock controls — not part of the design */}
			<div className="mb-6 flex flex-wrap items-center gap-3 rounded border border-dashed border-dusty-grey px-3 py-2 text-xs text-dusty-grey">
				<span className="font-semibold uppercase tracking-wider">Mock</span>
				<span>State:</span>
				<ViewToggleButton label="Has events" value="grid" selected={mockState === "some"} onClick={() => setMockState("some")} />
				<ViewToggleButton label="None yet" value="list" selected={mockState === "empty"} onClick={() => setMockState("empty")} />
				<ViewToggleButton label="Signed out" value="map" selected={mockState === "signedOut"} onClick={() => setMockState("signedOut")} />
				<span className="ml-4">My events as:</span>
				<ViewToggleButton label="Rows" value="list" selected={mineStyle === "rows"} onClick={() => setMineStyle("rows")} />
				<ViewToggleButton label="Cards" value="grid" selected={mineStyle === "cards"} onClick={() => setMineStyle("cards")} />
				<span className="ml-auto italic">Seed events, dates shifted forward</span>
			</div>

			<div className="max-w-6xl mx-auto w-full">
				{/* Header */}
				<div className="flex items-center justify-between gap-4 mb-6">
					<HeadingTitle title="Events" />
					{mockState !== "signedOut" && createButton}
				</div>

				{/* My events */}
				<section className="mb-12">
					<h2 className="text-xs font-semibold uppercase tracking-wider text-misty-forest mb-3">My events</h2>

					{mockState === "signedOut" ? (
						<p className="text-sm text-warm-grey">
							<Link href={LOGIN} className="text-rich-brown underline">Log in</Link> to see events you&apos;re hosting, invited to, or going to.
						</p>
					) : mockState === "empty" ? (
						<div className="rounded-xl border border-soft-grey bg-grey-white shadow-glow px-6 py-10 text-center">
							<p className="text-lg font-semibold text-rich-brown mb-1">Find or create an event!</p>
							<p className="text-sm text-dusty-grey mb-5">Events you host, are invited to, or RSVP to will collect here.</p>
							<div className="flex justify-center">{createButton}</div>
						</div>
					) : (
						<TabbedPanel
							key={firstNonEmpty}
							topTabs={BUCKET_TABS}
							leftTabs={[{ id: "me", label: "me" }]}
							defaultTop={firstNonEmpty}
							collapseLeftOnMobile
							fitContent
							getCount={(_l, top) => mine[top].length}
							renderLeftTab={() =>
								activeEntity && (
									<ProfileTag
										entity={activeEntity as CardUser | CardPageWithRole}
										asLink={false}
										variant="compact"
										align="right"
										className="!border-0 !bg-transparent hover:!bg-transparent w-full"
									/>
								)
							}
							renderContent={(_l, top) => {
								const entries = mine[top];
								if (entries.length === 0) {
									return <p className="px-6 py-10 text-sm text-dusty-grey text-center">{EMPTY_TAB_COPY[top]}</p>;
								}
								return mineStyle === "rows" ? (
									<div className="divide-y divide-soft-grey py-1">
										{entries.map((e) => <AgendaRow key={e.event.id} {...e} />)}
									</div>
								) : (
									<div className="grid gap-4 p-4 sm:grid-cols-2 lg:grid-cols-3">
										{entries.map((e) => <CollectionCard key={e.event.id} item={e.event} />)}
									</div>
								);
							}}
						/>
					)}
				</section>

				{/* Browse: events-only collection */}
				<section className="border-t pt-8">
					<div className="flex items-center justify-between gap-4 mb-4">
						<h2 className="text-2xl font-bold">Find events</h2>
						<div className="flex-1 max-w-lg ml-auto">
							<SearchBar searchValue={search} onSearchChange={setSearch} />
						</div>
					</div>
					<div className="flex flex-wrap items-end gap-4 mb-8">
						<div className="flex-1 min-w-60">
							<p className="text-xs font-semibold uppercase tracking-wider text-misty-forest mb-2">Explore by topic</p>
							<TagInputField tags={selectedTags} onTagsChange={setSelectedTags} />
						</div>
						<ViewToggle view={view} onViewChange={setView} hasLocationData={hasLocationData} />
					</div>

					{loading ? (
						<p className="text-center py-12">Loading events...</p>
					) : (
						<>
							<FilteredCollection items={paginatedItems} view={view} />
							<PaginationControls currentPage={currentPage} totalPages={totalPages} onPrevious={previousPage} onNext={nextPage} />
						</>
					)}
				</section>
			</div>

			{createOpen && <NewItemModal onClose={() => setCreateOpen(false)} />}
		</PageLayout>
	);
}
