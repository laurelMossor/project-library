// ⚠️ SERVER-ONLY: stateless HMAC tokens, keyed by purpose.
//
// Unsubscribe tokens stay byte-identical to the pre-extraction format: purpose ""
// HMACs the payload alone. Other purposes prefix the HMAC input (`ics:…`, `rsvp:…`)
// so a token for one job cannot verify as another.

import { createHmac, timingSafeEqual } from "node:crypto";

const SECRET = process.env.UNSUBSCRIBE_SECRET || process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || "";

function hmac(message: string): string {
	return createHmac("sha256", SECRET).update(message).digest("base64url");
}

function signMessage(purpose: string, encodedPayload: string): string {
	return hmac(purpose ? `${purpose}:${encodedPayload}` : encodedPayload);
}

/** Build a `<payload>.<sig>` token. Empty purpose keeps the HMAC input as the payload only. */
export function signToken(purpose: string, payload: unknown): string {
	const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
	return `${encoded}.${signMessage(purpose, encoded)}`;
}

/** Verify + decode a token for one purpose; null if malformed, tampered, or unconfigured. */
export function verifyToken<T>(purpose: string, token: string): T | null {
	if (!SECRET) return null;
	const dot = token.lastIndexOf(".");
	if (dot <= 0) return null;
	const encoded = token.slice(0, dot);
	const sig = token.slice(dot + 1);
	const expected = signMessage(purpose, encoded);
	const a = Buffer.from(sig);
	const b = Buffer.from(expected);
	if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
	try {
		return JSON.parse(Buffer.from(encoded, "base64url").toString()) as T;
	} catch {
		return null;
	}
}

const CALENDAR_TOKEN_PURPOSE = "ics";

export function signCalendarToken(eventId: string): string {
	return signToken(CALENDAR_TOKEN_PURPOSE, { e: eventId });
}

/**
 * The purpose "ics" is in the HMAC, so no other token passes. Links already sent carry a
 * `k: "ics"` field too; it's ignored, so they keep working.
 */
export function verifyCalendarToken(token: string): { e: string } | null {
	const payload = verifyToken<{ e?: unknown }>(CALENDAR_TOKEN_PURPOSE, token);
	if (!payload || typeof payload.e !== "string") return null;
	return { e: payload.e };
}

const RSVP_TOKEN_PURPOSE = "rsvp";

export function signRsvpToken(eventId: string, rsvpId: string): string {
	return signToken(RSVP_TOKEN_PURPOSE, { e: eventId, r: rsvpId });
}

export function verifyRsvpToken(token: string): { e: string; r: string } | null {
	const payload = verifyToken<{ e?: unknown; r?: unknown }>(RSVP_TOKEN_PURPOSE, token);
	if (!payload || typeof payload.e !== "string" || typeof payload.r !== "string") return null;
	return { e: payload.e, r: payload.r };
}

/** An event invite's emailed link and cookie: event id + invite id. Its own purpose, so no other token passes. */
const INVITE_TOKEN_PURPOSE = "invite";

export function signInviteToken(eventId: string, inviteId: string): string {
	return signToken(INVITE_TOKEN_PURPOSE, { e: eventId, i: inviteId });
}

export function verifyInviteToken(token: string): { e: string; i: string } | null {
	const payload = verifyToken<{ e?: unknown; i?: unknown }>(INVITE_TOKEN_PURPOSE, token);
	if (!payload || typeof payload.e !== "string" || typeof payload.i !== "string") return null;
	return { e: payload.e, i: payload.i };
}
