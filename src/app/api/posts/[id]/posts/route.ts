import { NextResponse } from "next/server";
import { getUpdates } from "@/lib/utils/server/post";
import { getViewerContext } from "@/lib/utils/server/visibility";
import { notFound, serverError } from "@/lib/utils/errors";

// GET /api/posts/[id]/posts — updates under a post.
// The parent gate lives in getUpdates: missing or not viewable → null → 404.
export async function GET(
	_request: Request,
	{ params }: { params: Promise<{ id: string }> }
) {
	const { id } = await params;

	try {
		const viewer = await getViewerContext();
		const posts = await getUpdates({ type: "POST", id }, viewer);
		if (!posts) return notFound("Post not found");
		return NextResponse.json(posts);
	} catch (error) {
		console.error("Error fetching post updates:", error);
		return serverError("Failed to fetch posts");
	}
}
