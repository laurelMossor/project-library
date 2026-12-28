// RSVP status vocabulary — the single source for attendee sets, as roles.ts is for pages.
// Pure constants plus a type-only Prisma import (erased from client bundles).

import type { RsvpStatus } from "@prisma/client";

/** Going, Maybe, and (later) Waitlist — people who still care about the event. */
export const ATTENDEE_STATUSES = ["GOING", "MAYBE", "WAITLIST"] as const satisfies readonly RsvpStatus[];

/** The answers a person gives on the RSVP form. Waitlist is never chosen: a full event assigns it. */
export const ANSWER_STATUSES = ["GOING", "MAYBE", "CANT_MAKE_IT"] as const satisfies readonly RsvpStatus[];

export const RSVP_STATUS_LABELS: Record<RsvpStatus, string> = {
	GOING: "Going",
	MAYBE: "Maybe",
	CANT_MAKE_IT: "Can't make it",
	WAITLIST: "Waitlist",
};

export type EventAudience = "HOSTS" | "ATTENDEES" | "GOING";

/** Who an EVENT-target notification reaches, by RSVP status. HOSTS are Permission rows, not this map. */
export const AUDIENCE_RSVP_STATUSES = {
	ATTENDEES: ATTENDEE_STATUSES,
	GOING: ["GOING"],
} as const satisfies Record<Exclude<EventAudience, "HOSTS">, readonly RsvpStatus[]>;
