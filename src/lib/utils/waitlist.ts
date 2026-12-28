import type { RsvpStatus } from "@prisma/client";

/** Headcount for one RSVP: the person plus their plus-ones. */
export function partySize(guestCount: number): number {
	return 1 + guestCount;
}

/** True when this party fits under the limit (or there is no limit). */
export function fitsAtCapacity(capacity: number | null, head: number, party: number): boolean {
	return capacity == null || head + party <= capacity;
}

/**
 * A Going request either fits, joins the waitlist, or is refused (already Going, no room for a plus-one).
 * Clients never send WAITLIST — treat that as Going before calling this.
 */
export function assignGoingStatus(input: {
	existingStatus?: RsvpStatus | null;
	capacity: number | null;
	headExcludingSelf: number;
	party: number;
}): { status: "GOING" | "WAITLIST" } | { error: string } {
	if (fitsAtCapacity(input.capacity, input.headExcludingSelf, input.party)) {
		return { status: "GOING" };
	}
	if (input.existingStatus === "GOING") {
		return { error: "There's no room for a plus-one." };
	}
	return { status: "WAITLIST" };
}

/** First parties in line who fit. Skip ones that don't — they stay waiting. */
export function choosePromotions<T extends { party: number }>(
	waiting: T[],
	capacity: number | null,
	head: number,
): T[] {
	const picked: T[] = [];
	let used = head;
	for (const row of waiting) {
		if (!fitsAtCapacity(capacity, used, row.party)) continue;
		picked.push(row);
		used += row.party;
	}
	return picked;
}

/**
 * Room for one but not two: someone not yet Going can't bring a +1 to the last spot.
 * (A full event sends them to the waitlist instead.)
 */
export function plusOneBlocked(savedStatus: RsvpStatus | null | undefined, spotsLeft: number | null | undefined): boolean {
	return savedStatus !== "GOING" && spotsLeft != null && spotsLeft > 0 && !fitsAtCapacity(spotsLeft, 0, partySize(1));
}
