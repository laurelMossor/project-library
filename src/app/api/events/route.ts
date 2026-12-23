import { NextResponse } from "next/server";
import { prisma } from "@/lib/utils/server/prisma";
import { serverError } from "@/lib/utils/errors";
import { enforceRateLimit } from "@/lib/utils/server/rate-limit";
import { eventCollectionFields } from "@/lib/utils/server/fields";
import { toCollectionEvents } from "@/lib/utils/server/event";
import { eventsOnExplore } from "@/lib/utils/server/visibility";
import { contentSearchClauses } from "@/lib/utils/server/search";

function parseNumber(value: unknown): number | null {
	if (typeof value === "number" && Number.isFinite(value)) {
		return value;
	}
	if (typeof value === "string") {
		const parsed = Number(value);
		return Number.isFinite(parsed) ? parsed : null;
	}
	return null;
}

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

	const { searchParams } = new URL(request.url);
	const search = searchParams.get("search") || undefined;
	const limit = parseNumber(searchParams.get("limit"));
	const offset = parseNumber(searchParams.get("offset"));

	// Enforce max limit (100 items per request)
	const MAX_LIMIT = 100;
	const enforcedLimit =
		typeof limit === "number" && limit > 0 ? Math.min(limit, MAX_LIMIT) : 50;

	try {
		const events = await prisma.event.findMany({
			where: { AND: [eventsOnExplore(), ...contentSearchClauses(search)] },
			select: eventCollectionFields,
			orderBy: { eventDateTime: "asc" },
			take: enforcedLimit,
			...(typeof offset === "number" && offset >= 0 ? { skip: offset } : {}),
		});

		return NextResponse.json(await toCollectionEvents(events));
	} catch (error) {
		console.error("GET /api/events error:", error);
		return serverError("Failed to fetch events");
	}
}
