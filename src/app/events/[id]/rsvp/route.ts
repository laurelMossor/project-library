import { NextResponse } from "next/server";
import { enforceRateLimit } from "@/lib/utils/server/rate-limit";
import { recognizeRsvpFromToken, rsvpCookieExpires, setRsvpCookie } from "@/lib/utils/server/rsvp-access";
import { EVENT_DETAIL, RSVP_TOKEN_QUERY } from "@/lib/const/routes";

/**
 * GET /events/[id]/rsvp?t=
 * Prefetch-safe manage link: verify the token, set the recognition cookie, redirect
 * to the event. A bad token redirects without the cookie. Changes no RSVP data.
 */
export async function GET(
	request: Request,
	{ params }: { params: Promise<{ id: string }> },
) {
	const limited = await enforceRateLimit(request, "event-rsvp-link", {
		maxRequests: 60,
		windowMs: 60 * 1000,
	});
	if (limited) return limited;

	const { id } = await params;
	const token = new URL(request.url).searchParams.get(RSVP_TOKEN_QUERY);
	const rsvp = await recognizeRsvpFromToken(id, token);
	if (rsvp) {
		await setRsvpCookie(
			id,
			rsvp.id,
			rsvpCookieExpires(rsvp.event.eventDateTime, rsvp.event.eventEndDateTime),
		);
	}

	return NextResponse.redirect(new URL(EVENT_DETAIL(id), request.url), 303);
}
