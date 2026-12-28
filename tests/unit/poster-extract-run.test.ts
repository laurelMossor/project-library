/**
 * runExtraction (poster-extract-run.ts) is the read-only half of Poster Catcher: it must never
 * write, so `npm run poster:try` is safe on real posters. Only the model is mocked; the status
 * and date logic run for real.
 */
import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

vi.mock("ai", () => ({ generateObject: vi.fn() }));

import { generateObject } from "ai";
import { runExtraction, imageBuffer, NO_LINK, DEFAULT_MODEL } from "@/lib/utils/server/poster-extract-run";

const FUTURE = "2099-03-14T19:00:00-07:00";
const found = (over: Record<string, unknown> = {}) => ({
	object: {
		found: true,
		title: "Pi Night",
		content: "Bring a pie.",
		eventDate: FUTURE,
		eventTimezone: "America/Los_Angeles",
		location: "123 Main St",
		tags: ["Math"],
		...over,
	},
});
const base = { caption: "Pi night at the library, bring a pie!", sourceUrl: null, link: NO_LINK, image: null, capturedAt: new Date("2026-01-01") };

/** The image part handed to the model on the last call, if any. */
function imagePart() {
	const call = vi.mocked(generateObject).mock.calls.at(-1)![0] as unknown as {
		messages: { content: { type: string; image?: unknown; mediaType?: string }[] }[];
	};
	return call.messages[0].content.find((p) => p.type === "image");
}

beforeEach(() => {
	vi.mocked(generateObject).mockReset();
	// Geocoding (Nominatim) is the only other network call; answer it with no hit.
	vi.stubGlobal("fetch", vi.fn(async () => new Response("[]", { status: 200 })));
});
afterEach(() => vi.unstubAllGlobals());

describe("runExtraction never writes", () => {
	test("the module imports nothing that writes (prisma, telegram, image rows, storage values)", () => {
		const src = readFileSync(resolve(__dirname, "../../src/lib/utils/server/poster-extract-run.ts"), "utf8");
		const imports = src.match(/^import .*$/gm) ?? [];
		for (const line of imports) {
			expect(line).not.toMatch(/["']\.\/(prisma|telegram|image-attachment)["']/);
			if (line.includes('"./storage"')) expect(line).toMatch(/^import type /);
		}
	});
});

describe("runExtraction", () => {
	test("nothing usable (no image, no link text, bare caption) → no-input, model never called", async () => {
		const out = await runExtraction({ ...base, caption: "https://x.co/a", sourceUrl: "https://x.co/a" });
		expect(out.kind).toBe("no-input");
		expect(generateObject).not.toHaveBeenCalled();
	});

	test("a future date → READY with the date set", async () => {
		vi.mocked(generateObject).mockResolvedValue(found() as never);
		const out = await runExtraction(base);
		expect(out.kind).toBe("extracted");
		if (out.kind !== "extracted") return;
		expect(out.status).toBe("READY");
		expect(out.fields.eventDate?.toISOString()).toBe(new Date(FUTURE).toISOString());
		expect(out.fields.tags).toEqual(["Math"]);
		expect(out.errorNote).toBeNull();
	});

	test("a past date → NEEDS_FIX, eventDate left empty", async () => {
		vi.mocked(generateObject).mockResolvedValue(found({ eventDate: "2001-01-01T19:00:00-08:00" }) as never);
		const out = await runExtraction(base);
		if (out.kind !== "extracted") throw new Error(out.kind);
		expect(out.status).toBe("NEEDS_FIX");
		expect(out.fields.eventDate).toBeNull();
		expect(out.errorNote).toMatch(/in the past/);
	});

	test("the model says no real event → not-found", async () => {
		vi.mocked(generateObject).mockResolvedValue(found({ found: false }) as never);
		expect((await runExtraction(base)).kind).toBe("not-found");
	});

	test("image bytes reach the model as an image part with their media type", async () => {
		vi.mocked(generateObject).mockResolvedValue(found() as never);
		const buffer = Buffer.from([1, 2, 3]);
		await runExtraction({ ...base, image: { buffer, contentType: "image/png" } });
		expect(imagePart()).toMatchObject({ type: "image", image: buffer, mediaType: "image/png" });
	});

	test("an image URL is passed through as a URL", async () => {
		vi.mocked(generateObject).mockResolvedValue(found() as never);
		const url = new URL("https://cdn.example.com/poster.jpg");
		await runExtraction({ ...base, image: url });
		expect(imagePart()?.image).toBe(url);
	});

	// Regression: posters stored as application/octet-stream were refused by the model. Naming
	// the type from the URL keeps the AI SDK from taking the download's wrong header instead.
	test("an image URL carries the media type its extension names", async () => {
		vi.mocked(generateObject).mockResolvedValue(found() as never);
		await runExtraction({ ...base, image: new URL("https://x.supabase.co/storage/v1/object/public/images/poster-catcher/1-a.jpg") });
		expect(imagePart()?.mediaType).toBe("image/jpeg");
		await runExtraction({ ...base, image: new URL("https://cdn.example.com/no-extension") });
		expect(imagePart()?.mediaType).toBeUndefined();
	});

	test("the model can be chosen per call", async () => {
		vi.mocked(generateObject).mockResolvedValue(found() as never);
		await runExtraction(base, { model: "google/gemini-2.5-flash" });
		expect(vi.mocked(generateObject).mock.calls[0][0]).toMatchObject({ model: "google/gemini-2.5-flash" });
		await runExtraction(base);
		expect(vi.mocked(generateObject).mock.calls[1][0]).toMatchObject({ model: process.env.POSTER_CATCHER_MODEL || DEFAULT_MODEL });
	});
});

describe("imageBuffer", () => {
	test("bytes pass through without a download", async () => {
		const download = vi.fn();
		const buffer = Buffer.from([1, 2]);
		expect(await imageBuffer({ buffer, contentType: "image/png" }, download)).toBe(buffer);
		expect(download).not.toHaveBeenCalled();
	});

	test("a URL is downloaded", async () => {
		const buffer = Buffer.from([3]);
		const download = vi.fn(async () => ({ buffer }));
		expect(await imageBuffer(new URL("https://cdn.example.com/p.jpg"), download)).toBe(buffer);
		expect(download).toHaveBeenCalledWith("https://cdn.example.com/p.jpg");
	});

	test("no image, or a download that fails → null", async () => {
		expect(await imageBuffer(null)).toBeNull();
		expect(await imageBuffer(new URL("https://cdn.example.com/p.jpg"), async () => null)).toBeNull();
	});
});
