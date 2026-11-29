import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/utils/server/session";
import { viewerFor } from "@/lib/utils/server/visibility";
import { getNotificationsForUser } from "@/lib/utils/server/notification";
import type { NotificationContextKey } from "@/lib/types/notification";
import { unauthorized, serverError } from "@/lib/utils/errors";

/**
 * GET /api/notifications?context=personal|<pageId>
 * The latest notifications for the given identity's bell, hydrated with actor + a precomputed href.
 * Scoped to the session user: `recipientUserId = session.userId`, so an arbitrary `context` can
 * never surface another user's rows (worst case, an empty list).
 */
export async function GET(request: Request) {
	try {
		const ctx = await getSessionContext();
		if (!ctx) return unauthorized();

		const context = (new URL(request.url).searchParams.get("context") ?? "personal") as NotificationContextKey;
		// Titles are read as the bell being opened, not whichever profile the session is on.
		const viewer = await viewerFor(ctx.userId, context === "personal" ? null : context);
		const items = await getNotificationsForUser(ctx.userId, context, viewer);
		return NextResponse.json({ items });
	} catch (error) {
		console.error("GET /api/notifications error:", error);
		return serverError();
	}
}
