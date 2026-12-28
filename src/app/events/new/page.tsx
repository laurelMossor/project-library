"use client";

import { createDraftEventAction } from "@/lib/actions/event";
import { CreateDraftRedirect } from "@/lib/components/layout/CreateDraftRedirect";
import { EVENT_DETAIL } from "@/lib/const/routes";

/**
 * /events/new — Creates a draft event and redirects to the event page for inline editing.
 * The event page IS the creation surface.
 */
export default function NewEventPage() {
	return <CreateDraftRedirect create={createDraftEventAction} detailHref={EVENT_DETAIL} noun="event" sendBrowserTimezone />;
}
