import { PostCollectionItem } from "../types/post";
import { API_POSTS } from "../const/routes";

// CLIENT-SIDE READS for views that still fetch on the client (Explore).
// Updates render on the server pages. Saves are Server Actions in src/lib/actions/post.ts.

/**
 * Fetch all posts with optional search query
 * Client-side utility that calls the /api/posts endpoint
 */
export async function fetchPosts(search?: string): Promise<PostCollectionItem[]> {
	const params = new URLSearchParams();
	if (search) params.set("search", search);
	const query = params.toString();
	const url = query ? `${API_POSTS}?${query}` : API_POSTS;

	const res = await fetch(url);

	if (!res.ok) {
		throw new Error("Failed to fetch posts");
	}

	return res.json();
}
