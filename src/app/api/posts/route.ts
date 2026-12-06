import { NextResponse } from "next/server";
import { prisma } from "@/lib/utils/server/prisma";
import { postsOnExplore } from "@/lib/utils/server/visibility";
import { serverError } from "@/lib/utils/errors";
import { enforceRateLimit } from "@/lib/utils/server/rate-limit";
import { getImagesForTargetsBatch } from "@/lib/utils/server/image-attachment";
import { postCollectionFields, toCollectionMeta } from "@/lib/utils/server/fields";
import { COLLECTION_TYPES } from "@/lib/types/collection";

/** Search clauses. Empty when there is no search, so the explore filter stands alone. */
function matchesSearch(search: string | undefined): object[] {
	if (!search) return [];
	return [{ OR: [
		{ title: { contains: search, mode: "insensitive" as const } },
		{ content: { contains: search, mode: "insensitive" as const } },
	] }];
}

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

	const { searchParams } = new URL(request.url);
	const search = searchParams.get("search") || undefined;
	const limit = parseNumber(searchParams.get("limit"));
	const offset = parseNumber(searchParams.get("offset"));

	// Enforce max limit (100 items per request)
	const MAX_LIMIT = 100;
	const enforcedLimit =
		typeof limit === "number" && limit > 0 ? Math.min(limit, MAX_LIMIT) : 50;

	try {
		const posts = await prisma.post.findMany({
			where: { AND: [postsOnExplore(), ...matchesSearch(search)] },
			select: postCollectionFields,
			orderBy: { createdAt: "desc" },
			take: enforcedLimit,
			...(typeof offset === "number" && offset >= 0 ? { skip: offset } : {}),
		});

		// Batch load images
		const postIds = posts.map((p) => p.id);
		const imagesMap = await getImagesForTargetsBatch("POST", postIds);

		// Transform to include type and images
		const postsWithImages = posts.map(({ _count, updates, ...p }) => ({
			...p,
			type: COLLECTION_TYPES.POST,
			images: imagesMap.get(p.id) || [],
			...toCollectionMeta({ _count, updates }),
		}));

		return NextResponse.json(postsWithImages);
	} catch (error) {
		console.error("GET /api/posts error:", error);
		return serverError("Failed to fetch posts");
	}
}
