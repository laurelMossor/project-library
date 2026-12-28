// Pure: which of the Events page's own tabs a profile sees, and which one to open first.

import type { MyEvents } from "@/lib/types/event";

/** Hosting always; Invited and Going only for a person, since a page is never a guest. */
export function myEventTabs(guestTabs: boolean): (keyof MyEvents)[] {
	return guestTabs ? ["hosting", "invited", "going"] : ["hosting"];
}

/** The first of those tabs with an event in it, or null when they're all empty. */
export function firstTabWithEvents(events: MyEvents, guestTabs: boolean): keyof MyEvents | null {
	return myEventTabs(guestTabs).find((tab) => events[tab].length > 0) ?? null;
}
