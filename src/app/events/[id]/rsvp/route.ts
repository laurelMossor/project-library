import { NextResponse } from "next/server";
import { enforceRateLimit } from "@/lib/utils/server/rate-limit";
import { setCookieFromLink } from "@/lib/utils/server/rsvp-access";
import { EVENT_DETAIL, EVENT_LINK_TOKEN_QUERY } from "@/lib/const/routes";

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
	await setCookieFromLink("rsvp", id, new URL(request.url).searchParams.get(EVENT_LINK_TOKEN_QUERY));
	return NextResponse.redirect(new URL(EVENT_DETAIL(id), request.url), 303);
}
