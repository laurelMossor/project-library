/**
 * RSVP types — derived from Prisma schema
 * Anonymous path: name + email (userId null). Authenticated members record userId.
 */

import type { CardUser } from "./card";
import type { RsvpStatus } from "@prisma/client";

export interface RsvpGuestItem {
	id: string;
	name: string | null;
}

export interface RsvpItem {
	id: string;
	eventId: string;
	userId: string | null;
	name: string;
	email: string;
	status: RsvpStatus;
	guests: RsvpGuestItem[];
	/** Present when userId is set — attribution-only embed for admin attendee list. */
	user?: CardUser | null;
	/** When the status last changed: the waitlist's order. */
	statusChangedAt: Date;
	createdAt: Date;
	updatedAt: Date;
}

export interface RsvpCreateInput {
	name: string;
	email: string;
	status: RsvpStatus;
	/** At most one plus-one (enforced in validation). */
	guests?: { name?: string }[];
}

export interface RsvpCountSummary {
	going: number;
	maybe: number;
	cantMakeIt: number;
	/** Host RSVPs only (excludes plus-ones). */
	total: number;
	/** Plus-ones attached to GOING host RSVPs. */
	guests: number;
	/** Capacity headcount: GOING hosts + their plus-ones. */
	goingTotal: number;
	waitlist: number;
	/** RSVPs still coming (`ATTENDEE_STATUSES`: Going, Maybe, waitlisted). A cancellation tells them; delete waits for it. */
	attendees: number;
	capacity: number | null;
	spotsLeft: number | null;
}

/**
 * What the RSVP form starts from for this viewer (`getViewerRsvp`). A member always has
 * `member` (their name and email prefill, even with no RSVP yet); a guest only when this
 * browser's cookie names their RSVP, and then `recognizedName` is set.
 */
export type ViewerRsvp = {
	name: string;
	email: string;
	/** Null until they've answered. */
	status: RsvpStatus | null;
	hasPlusOne: boolean;
	guestName: string | null;
	/** 1-based place when waitlisted. */
	waitlistPosition: number | null;
	member: CardUser | null;
	recognizedName: string | null;
};
