import { describe, test, expect } from "vitest";
import { linkTextFromHtml, NO_OPEN_GRAPH, parseOpenGraph } from "@/lib/utils/open-graph";

const BASE = "https://site.example.com/events/pi";

describe("parseOpenGraph", () => {
	test("reads the tags whichever attribute comes first", () => {
		const html = `<meta property="og:title" content="Pi Night"><meta content="Bring a pie" property="og:description">`;
		expect(parseOpenGraph(html, BASE)).toEqual({ ogImage: null, ogTitle: "Pi Night", ogDescription: "Bring a pie" });
	});

	test("decodes the common entities", () => {
		const html = `<meta property="og:title" content="Tom &amp; Jerry&#39;s &quot;night&quot;">`;
		expect(parseOpenGraph(html, BASE).ogTitle).toBe(`Tom & Jerry's "night"`);
	});

	test("a relative og:image resolves against the page", () => {
		const html = `<meta property="og:image" content="/img/poster.jpg">`;
		expect(parseOpenGraph(html, BASE).ogImage).toBe("https://site.example.com/img/poster.jpg");
	});

	test("falls back to twitter tags", () => {
		const html = `<meta name="twitter:title" content="Pi Night"><meta name="twitter:image" content="https://cdn.example.com/p.png">`;
		expect(parseOpenGraph(html, BASE)).toMatchObject({ ogTitle: "Pi Night", ogImage: "https://cdn.example.com/p.png" });
	});
});

describe("linkTextFromHtml", () => {
	test("the title and caption lead, then the body without scripts or tags", () => {
		const html = `<head><script>var x = 1;</script></head><body><p>Doors at 7</p></body>`;
		const og = { ...NO_OPEN_GRAPH, ogTitle: "Pi Night", ogDescription: "Bring a pie to share with everyone" };
		expect(linkTextFromHtml(html, og)).toBe("Pi Night\n\nBring a pie to share with everyone\n\nDoors at 7");
	});

	test("a caption that cleaning would empty is kept as sent", () => {
		const og = { ...NO_OPEN_GRAPH, ogDescription: "Hi" };
		expect(linkTextFromHtml("", og)).toBe("Hi");
	});

	test("capped at 4,000 characters", () => {
		expect(linkTextFromHtml(`<p>${"a".repeat(5000)}</p>`, NO_OPEN_GRAPH)).toHaveLength(4000);
	});

	test("a page with no text → null", () => {
		expect(linkTextFromHtml("<div></div>", NO_OPEN_GRAPH)).toBeNull();
	});
});
