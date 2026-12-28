import { NextResponse } from "next/server";
import { serverError } from "@/lib/utils/errors";
import { enforceRateLimit } from "@/lib/utils/server/rate-limit";
import { listExplorePosts } from "@/lib/utils/server/post";
import { listPaging } from "@/lib/utils/paging";

/**
 * GET /api/posts
 * List posts with optional filters
 * Public endpoint
 *
 * Creating a post is the `createDraftPostAction` Server Action (src/lib/actions/post.ts).
 */
export async function GET(request: Request) {
	// Rate limiting: 200 requests per minute per IP
	const limited = await enforceRateLimit(request, "search-posts", {
		maxRequests: 200,
		windowMs: 60 * 1000,
	});
	if (limited) return limited;

	try {
		return NextResponse.json(await listExplorePosts(listPaging(new URL(request.url).searchParams)));
	} catch (error) {
		console.error("GET /api/posts error:", error);
		return serverError("Failed to fetch posts");
	}
}
