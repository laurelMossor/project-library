import { NextResponse } from "next/server";
import { enforceRateLimit } from "@/lib/utils/server/rate-limit";
import { recognizeInviteFromToken, rsvpCookieExpires, setInviteCookie } from "@/lib/utils/server/rsvp-access";
import { EVENT_DETAIL, RSVP_TOKEN_QUERY } from "@/lib/const/routes";

/**
 * GET /events/[id]/invite?t=
 * The link in an event invite email. Prefetch-safe: verify the token, set the invite cookie while
 * the invite is live, redirect to the event. A bad or removed invite redirects without the cookie,
 * so the visitor sees what anyone else would (a locked stub for an invite-only event).
 */
export async function GET(
	request: Request,
	{ params }: { params: Promise<{ id: string }> },
) {
	const limited = await enforceRateLimit(request, "event-invite-link", {
		maxRequests: 60,
		windowMs: 60 * 1000,
	});
	if (limited) return limited;

	const { id } = await params;
	const token = new URL(request.url).searchParams.get(RSVP_TOKEN_QUERY);
	const invite = await recognizeInviteFromToken(id, token);
	if (invite) {
		await setInviteCookie(
			id,
			invite.id,
			rsvpCookieExpires(invite.event.eventDateTime, invite.event.eventEndDateTime),
		);
	}

	return NextResponse.redirect(new URL(EVENT_DETAIL(id), request.url), 303);
}
