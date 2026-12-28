// ⚠️ SERVER-ONLY: signed event links and their per-event cookies.
//
// RSVP: GET /events/[id]/rsvp?t= verifies the token and sets the "rsvp" cookie; it never writes
// RSVP rows. The cookie is ignored when the viewer is signed in (their account RSVP wins).
//
// Invite: GET /events/[id]/invite?t= (the link in an invite email) sets the "invite" cookie while
// the invite is live. It is read signed in or out (`linkedInviteIds`), so someone invited at an
// address their account doesn't use still gets in. Removing the invite ends it.

import { cookies } from "next/headers";
import { prisma } from "./prisma";
import { signInviteToken, signRsvpToken, verifyInviteToken, verifyRsvpToken } from "./signed-token";
import { eventEndsAt } from "@/lib/utils/event-time";
import { EVENT_DETAIL, EVENT_INVITE_WITH_TOKEN, EVENT_RSVP_WITH_TOKEN } from "@/lib/const/routes";
import { LIVE_EVENT_INVITE, rsvpItemInclude } from "./fields";
import type { RsvpItem } from "@/lib/types/rsvp";

const COOKIE = "rsvp";
const COOKIE_TTL_AFTER_END_MS = 30 * 24 * 60 * 60 * 1000;

function cookiePath(eventId: string): string {
	return EVENT_DETAIL(eventId);
}

function cookieOptions(eventId: string, expires: Date) {
	return {
		httpOnly: true,
		sameSite: "lax" as const,
		secure: process.env.NODE_ENV === "production",
		path: cookiePath(eventId),
		expires,
	};
}

/** Expiry for an event link's cookie (RSVP or invite): 30 days after the event ends (or two hours after start, if it has no end). */
export function eventLinkCookieExpires(start: Date | string, end?: Date | string | null): Date {
	return new Date(eventEndsAt(start, end).getTime() + COOKIE_TTL_AFTER_END_MS);
}

/** The RSVP id a signed RSVP token names, when it's for this event. No DB read. */
function guestRsvpIdFor(eventId: string, token: string | null | undefined): string | null {
	const payload = token ? verifyRsvpToken(token) : null;
	return payload?.e === eventId ? payload.r : null;
}

/** Relative manage-link path for an anonymous RSVP confirmation email. */
export function rsvpManageLink(eventId: string, rsvpId: string): string {
	return EVENT_RSVP_WITH_TOKEN(eventId, signRsvpToken(eventId, rsvpId));
}

/**
 * The anonymous RSVP a manage-link token names, or null. Member RSVPs are ignored
 * so a signed-in person's token cannot set the anonymous cookie.
 */
export async function recognizeRsvpFromToken(eventId: string, token: string | null) {
	const rsvpId = guestRsvpIdFor(eventId, token);
	if (!rsvpId) return null;
	return prisma.rsvp.findFirst({
		where: { id: rsvpId, eventId, userId: null },
		select: {
			id: true,
			event: { select: { eventDateTime: true, eventEndDateTime: true } },
		},
	});
}

export async function setRsvpCookie(eventId: string, rsvpId: string, expires: Date): Promise<void> {
	(await cookies()).set(COOKIE, signRsvpToken(eventId, rsvpId), cookieOptions(eventId, expires));
}

export async function clearRsvpCookie(eventId: string): Promise<void> {
	(await cookies()).delete({ name: COOKIE, path: cookiePath(eventId) });
}

/**
 * The guest RSVP id this request's cookie names, or null. No DB read: the token is signed.
 * The browser only sends the cookie on `/events/{id}` paths, so it names that event's RSVP.
 * Feeds `getViewerContext` (rule 10, "an RSVP keeps the event"); read it nowhere else.
 */
export async function recognizedGuestRsvpId(): Promise<string | null> {
	const raw = (await cookies()).get(COOKIE)?.value;
	if (!raw) return null;
	return verifyRsvpToken(raw)?.r ?? null;
}

const INVITE_COOKIE = "invite";

/** Relative link for an event invite email. It opens the event for whoever holds it, while the invite is live. */
export function inviteLink(eventId: string, inviteId: string): string {
	return EVENT_INVITE_WITH_TOKEN(eventId, signInviteToken(eventId, inviteId));
}

/** The live invite an invite-link token names, with its event's times for the cookie expiry. Null otherwise. */
export async function recognizeInviteFromToken(eventId: string, token: string | null) {
	const payload = typeof token === "string" ? verifyInviteToken(token) : null;
	if (payload?.e !== eventId) return null;
	return prisma.eventInvite.findFirst({
		where: { id: payload.i, eventId, ...LIVE_EVENT_INVITE },
		select: { id: true, event: { select: { eventDateTime: true, eventEndDateTime: true } } },
	});
}

export async function setInviteCookie(eventId: string, inviteId: string, expires: Date): Promise<void> {
	(await cookies()).set(INVITE_COOKIE, signInviteToken(eventId, inviteId), cookieOptions(eventId, expires));
}

/**
 * The invite id this request's invite cookie names, or null. No DB read: the token is signed, and
 * the visibility clause checks the invite is still live. Sent only on `/events/{id}` paths.
 * Feeds the viewer (`withLinkedInvites` in visibility.ts); read it nowhere else.
 */
export async function recognizedInviteId(): Promise<string | null> {
	const raw = (await cookies()).get(INVITE_COOKIE)?.value;
	if (!raw) return null;
	return verifyInviteToken(raw)?.i ?? null;
}

/**
 * The anonymous RSVP this browser is recognized as, or null. Signed-in viewers are never
 * recognized this way — their account RSVP is the source of truth.
 */
export async function getAnonymousRsvp(eventId: string): Promise<RsvpItem | null> {
	const rsvpId = guestRsvpIdFor(eventId, (await cookies()).get(COOKIE)?.value);
	if (!rsvpId) return null;
	return prisma.rsvp.findFirst({
		where: { id: rsvpId, eventId, userId: null },
		include: rsvpItemInclude,
	}) as Promise<RsvpItem | null>;
}

/**
 * What the two link routes (`/events/[id]/rsvp`, `/events/[id]/invite`) do: verify the token and,
 * when it names a guest RSVP or a live invite on this event, set its cookie. A bad token sets nothing.
 */
export async function setCookieFromLink(kind: "rsvp" | "invite", eventId: string, token: string | null): Promise<void> {
	if (kind === "rsvp") {
		const rsvp = await recognizeRsvpFromToken(eventId, token);
		if (rsvp) await setRsvpCookie(eventId, rsvp.id, eventLinkCookieExpires(rsvp.event.eventDateTime, rsvp.event.eventEndDateTime));
		return;
	}
	const invite = await recognizeInviteFromToken(eventId, token);
	if (invite) await setInviteCookie(eventId, invite.id, eventLinkCookieExpires(invite.event.eventDateTime, invite.event.eventEndDateTime));
}
