import { NextResponse } from "next/server";
import { notFound, serverError } from "@/lib/utils/errors";
import { enforceRateLimit } from "@/lib/utils/server/rate-limit";
import { getViewerContext } from "@/lib/utils/server/visibility";
import { getEventForCalendar } from "@/lib/utils/server/event-ics";
import { buildIcs, eventCalendarFields } from "@/lib/utils/event-calendar";
import { absoluteUrl } from "@/lib/utils/server/url";
import { API_EVENT_CALENDAR, CALENDAR_TOKEN_QUERY, EVENT_DETAIL } from "@/lib/const/routes";

/**
 * GET /api/events/[id]/calendar
 * An .ics download. Opens when the viewer can see the event, or with a signed
 * calendar token (`?t=`) for links in emails.
 */
export async function GET(
	request: Request,
	{ params }: { params: Promise<{ id: string }> },
) {
	const limited = await enforceRateLimit(request, "event-calendar", {
		maxRequests: 60,
		windowMs: 60 * 1000,
	});
	if (limited) return limited;

	const { id } = await params;

	try {
		const token = new URL(request.url).searchParams.get(CALENDAR_TOKEN_QUERY);
		const event = await getEventForCalendar(id, await getViewerContext(), token);
		if (!event) return notFound("Event not found");

		const ics = buildIcs({
			...eventCalendarFields(event, absoluteUrl(EVENT_DETAIL(event.id))),
			id: event.id,
			updatedAt: event.updatedAt,
			cancelled: Boolean(event.cancelledAt),
		});

		return new NextResponse(ics, {
			headers: {
				"Content-Type": "text/calendar; charset=utf-8",
				"Content-Disposition": 'attachment; filename="event.ics"',
			},
		});
	} catch (error) {
		console.error(`GET ${API_EVENT_CALENDAR(id)} error:`, error);
		return serverError("Failed to build calendar");
	}
}
