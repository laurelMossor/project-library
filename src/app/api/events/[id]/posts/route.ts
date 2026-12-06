import { NextResponse } from "next/server";
import { getUpdates } from "@/lib/utils/server/post";
import { getViewerContext } from "@/lib/utils/server/visibility";
import { notFound, serverError } from "@/lib/utils/errors";

// GET /api/events/[id]/posts - updates on an event.
// The parent gate lives in getUpdates: missing or not viewable → null → 404.
export async function GET(
	request: Request,
	{ params }: { params: Promise<{ id: string }> }
) {
	const { id } = await params;

	try {
		const viewer = await getViewerContext();
		const posts = await getUpdates({ type: "EVENT", id }, viewer);
		if (!posts) return notFound("Event not found");
		return NextResponse.json(posts);
	} catch (error) {
		console.error("Error fetching posts:", error);
		return serverError("Failed to fetch posts");
	}
}
