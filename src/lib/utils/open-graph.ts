// Pure: read a page's Open Graph tags and text out of its HTML. No fetching here: poster-extract-run
// fetches the page, so these stay importable by tests and scripts without the network.

import { cleanSocialDescription } from "./text";

export type OpenGraph = { ogImage: string | null; ogTitle: string | null; ogDescription: string | null };

export const NO_OPEN_GRAPH: OpenGraph = { ogImage: null, ogTitle: null, ogDescription: null };

/** Resolve a possibly-relative URL against a base; return null if it can't be parsed. */
function absolutize(url: string, base: string): string | null {
	try {
		return new URL(url, base).toString();
	} catch {
		return null;
	}
}

/** Decode the handful of HTML entities that commonly appear in og:description caption text. */
function decodeEntities(s: string): string {
	return s
		.replace(/&amp;/g, "&")
		.replace(/&quot;/g, '"')
		.replace(/&#0?39;/g, "'")
		.replace(/&#x27;/gi, "'")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&nbsp;/g, " ");
}

/** First `<meta>` content whose property/name matches one of `keys` (order-agnostic on attributes). */
function metaContent(html: string, keys: string[]): string | null {
	const group = keys.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
	const patterns = [
		new RegExp(`<meta[^>]+(?:property|name)=["'](?:${group})["'][^>]+content=["']([^"']*)["']`, "i"),
		new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["'](?:${group})["']`, "i"),
	];
	for (const p of patterns) {
		const m = html.match(p);
		if (m?.[1]) return decodeEntities(m[1]);
	}
	return null;
}

/** Parse the Open Graph fields we care about out of raw HTML. */
export function parseOpenGraph(html: string, baseUrl: string): OpenGraph {
	const rawImage = metaContent(html, ["og:image", "og:image:url", "twitter:image", "twitter:image:src"]);
	return {
		ogImage: rawImage ? absolutize(rawImage, baseUrl) : null,
		ogTitle: metaContent(html, ["og:title", "twitter:title"]),
		ogDescription: metaContent(html, ["og:description", "twitter:description"]),
	};
}

/**
 * The text to show the model for a page: its Open Graph title and caption first (high signal),
 * then the stripped body, capped at 4,000 characters. Null when the page has no text.
 */
export function linkTextFromHtml(html: string, og: OpenGraph): string | null {
	// Clean the caption, but fall back to the raw description if cleaning nuked it — never lose content.
	const cleaned = og.ogDescription ? cleanSocialDescription(og.ogDescription) : null;
	const caption = cleaned && cleaned.length >= 10 ? cleaned : og.ogDescription;
	const ogText = [og.ogTitle, caption].filter(Boolean).join("\n\n");
	// Crude tag strip of the body — enough for context, not a parser.
	const bodyText = html
		.replace(/<script[\s\S]*?<\/script>/gi, " ")
		.replace(/<style[\s\S]*?<\/style>/gi, " ")
		.replace(/<[^>]+>/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	return [ogText, bodyText].filter(Boolean).join("\n\n").slice(0, 4000) || null;
}
