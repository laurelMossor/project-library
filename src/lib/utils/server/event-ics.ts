// ⚠️ SERVER-ONLY: calendar download data. The route must not query Prisma.

import { prisma } from "./prisma";
import { requireViewableEvent, type ViewerContext } from "./visibility";
import { verifyCalendarToken } from "./signed-token";

/**
 * Event fields for an .ics download. Opens when the viewer can see it, or with a
 * signed calendar token (`?t=`) for links in emails. Hidden and missing are both null.
 */
export async function getEventForCalendar(
	eventId: string,
	viewer: ViewerContext,
	token: string | null,
) {
	const visible = await requireViewableEvent(eventId, viewer);
	const fromToken = typeof token === "string" ? verifyCalendarToken(token) : null;
	if (!visible && fromToken?.e !== eventId) return null;
	return prisma.event.findUnique({
		where: { id: eventId },
		select: {
			id: true,
			title: true,
			content: true,
			eventDateTime: true,
			eventEndDateTime: true,
			location: true,
			updatedAt: true,
			cancelledAt: true,
		},
	});
}
