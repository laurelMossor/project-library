import { NextResponse } from "next/server";
import { serverError } from "@/lib/utils/errors";
import { enforceRateLimit } from "@/lib/utils/server/rate-limit";
import { listExploreEvents } from "@/lib/utils/server/event";
import { listPaging } from "@/lib/utils/paging";

/**
 * GET /api/events
 * List events with optional search/pagination
 * Public endpoint (no auth required)
 *
 * Creating an event is the `createEventAction` Server Action (src/lib/actions/event.ts).
 */
export async function GET(request: Request) {
	// Rate limiting: 60 requests per minute per IP
	const limited = await enforceRateLimit(request, "search-events", {
		maxRequests: 60,
		windowMs: 60 * 1000,
	});
	if (limited) return limited;

	try {
		return NextResponse.json(await listExploreEvents(listPaging(new URL(request.url).searchParams)));
	} catch (error) {
		console.error("GET /api/events error:", error);
		return serverError("Failed to fetch events");
	}
}
