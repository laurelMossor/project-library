/**
 * Contract tests for extractSubmission (poster-extract.ts): the saving + replying half of
 * Poster Catcher. These pin the prod behavior that existed before extraction was split out:
 * which rows are written, what the sender is told, and when a link's og:image is adopted.
 * The model, the network, the DB, storage and Telegram are mocked; the real run module runs.
 */
import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("ai", () => ({ generateObject: vi.fn() }));
vi.mock("@/lib/utils/server/prisma", () => ({
	prisma: { eventSubmission: { findUnique: vi.fn(), update: vi.fn() } },
}));
vi.mock("@/lib/utils/server/telegram", () => ({ sendTelegramMessage: vi.fn() }));
vi.mock("@/lib/utils/server/image-attachment", () => ({
	storeImage: vi.fn(async () => ({ image: { id: "img-og", url: "https://store.example.com/uploads/og.jpg" } })),
	attachImage: vi.fn(),
}));
vi.mock("@/lib/utils/server/storage", () => ({ localStorageFile: vi.fn(() => null) }));
vi.mock("@/lib/utils/server/safe-fetch", () => ({ safeFetch: vi.fn() }));
vi.mock("@/lib/utils/server/poster-crop", () => ({ cropToPoster: vi.fn(async () => null) }));

import { generateObject } from "ai";
import { prisma } from "@/lib/utils/server/prisma";
import { sendTelegramMessage } from "@/lib/utils/server/telegram";
import { storeImage } from "@/lib/utils/server/image-attachment";
import { safeFetch } from "@/lib/utils/server/safe-fetch";
import { cropToPoster } from "@/lib/utils/server/poster-crop";
import { extractSubmission } from "@/lib/utils/server/poster-extract";

const FUTURE = "2099-03-14T19:00:00-07:00";
const STORED = "https://store.example.com/uploads/poster.jpg";

function submission(over: Record<string, unknown> = {}) {
	return {
		id: "sub-1",
		submitterTelegramId: "42",
		sourceUrl: null,
		rawCaption: "Pi night at the library, bring a pie!",
		rawImageId: "img-1",
		rawImage: { url: STORED, path: "poster-catcher/poster.jpg" },
		submittedAt: new Date("2026-01-01"),
		...over,
	};
}
const modelSays = (over: Record<string, unknown> = {}) =>
	vi.mocked(generateObject).mockResolvedValue({
		object: { found: true, title: "Pi Night", content: "Bring a pie.", eventDate: FUTURE, eventTimezone: "America/Los_Angeles", location: null, tags: [], ...over },
	} as never);
const updateData = () => vi.mocked(prisma.eventSubmission.update).mock.calls.at(-1)![0].data as Record<string, unknown>;
const lastReply = () => vi.mocked(sendTelegramMessage).mock.calls.at(-1)![1];
const modelImage = () => {
	const args = vi.mocked(generateObject).mock.calls.at(-1)![0] as unknown as { messages: { content: { type: string; image?: unknown }[] }[] };
	return args.messages[0].content.find((p) => p.type === "image")?.image;
};

/** A page with an og:image, then the image bytes. */
function linkWithOgImage() {
	vi.mocked(safeFetch).mockImplementation(async (url: string | URL) =>
		String(url).endsWith("og.jpg")
			? new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/jpeg" } })
			: new Response(`<html><head><meta property="og:title" content="Pi Night"><meta property="og:image" content="https://site.example.com/og.jpg"></head><body>Pi night</body></html>`),
	);
}

beforeEach(() => {
	vi.clearAllMocks();
	process.env.AI_GATEWAY_API_KEY = "test-key";
	process.env.POSTER_CATCHER_AUTHOR_USER_ID = "author-1";
	vi.stubGlobal("fetch", vi.fn(async () => new Response("[]"))); // geocode: no hit
});
afterEach(() => vi.unstubAllGlobals());

describe("extractSubmission (saving + replies)", () => {
	test("no gateway key → NEEDS_FIX, manual-fill reply, model never called", async () => {
		delete process.env.AI_GATEWAY_API_KEY;
		vi.mocked(prisma.eventSubmission.findUnique).mockResolvedValue(submission() as never);
		await extractSubmission("sub-1");
		expect(updateData()).toMatchObject({ status: "NEEDS_FIX" });
		expect(lastReply()).toMatch(/Automatic extraction is off/);
		expect(generateObject).not.toHaveBeenCalled();
	});

	test("READY: the model sees the stored URL, every field is saved, the reply links to review", async () => {
		vi.mocked(prisma.eventSubmission.findUnique).mockResolvedValue(submission() as never);
		modelSays();
		await extractSubmission("sub-1");
		expect(modelImage()).toEqual(new URL(STORED));
		expect(updateData()).toMatchObject({ status: "READY", rawImageId: "img-1", title: "Pi Night", errorNote: null, tags: [] });
		expect((updateData().eventDate as Date).toISOString()).toBe(new Date(FUTURE).toISOString());
		expect(updateData().content).toMatch(/^Bring a pie\./);
		expect(lastReply()).toMatch(/✅ Added to review\.\n\[Open review →\]\(.*\/admin\/submissions\)/);
	});

	test("link with an og:image and an author id → the image is stored, attached, and shown to the model by its stored URL", async () => {
		vi.mocked(prisma.eventSubmission.findUnique).mockResolvedValue(
			submission({ rawImageId: null, rawImage: null, sourceUrl: "https://site.example.com/e", rawCaption: "https://site.example.com/e" }) as never,
		);
		linkWithOgImage();
		modelSays();
		await extractSubmission("sub-1");
		expect(storeImage).toHaveBeenCalledOnce();
		expect(storeImage).toHaveBeenCalledWith(expect.anything(), { folder: "poster-catcher", uploadedByUserId: "author-1" });
		expect(modelImage()).toEqual(new URL("https://store.example.com/uploads/og.jpg"));
		expect(updateData()).toMatchObject({ status: "READY", rawImageId: "img-og" });
	});

	test("link with an og:image but no author id → nothing stored, no image for the model", async () => {
		delete process.env.POSTER_CATCHER_AUTHOR_USER_ID;
		vi.mocked(prisma.eventSubmission.findUnique).mockResolvedValue(
			submission({ rawImageId: null, rawImage: null, sourceUrl: "https://site.example.com/e", rawCaption: "https://site.example.com/e" }) as never,
		);
		linkWithOgImage();
		modelSays();
		await extractSubmission("sub-1");
		expect(storeImage).not.toHaveBeenCalled();
		// The author is checked before the download: the og:image is never fetched.
		expect(vi.mocked(safeFetch).mock.calls.map(([url]) => String(url))).not.toContain("https://site.example.com/og.jpg");
		expect(modelImage()).toBeUndefined();
		expect(updateData()).toMatchObject({ rawImageId: null });
	});

	test("model finds no real event → FAILED, the poster stays attached", async () => {
		vi.mocked(prisma.eventSubmission.findUnique).mockResolvedValue(submission() as never);
		modelSays({ found: false });
		await extractSubmission("sub-1");
		expect(updateData()).toMatchObject({ status: "FAILED", rawImageId: "img-1", errorNote: expect.stringMatching(/real event/) });
		expect(lastReply()).toMatch(/couldn't find a real event/);
	});

	test("unreadable link and no poster → FAILED with the link note, model skipped", async () => {
		vi.mocked(prisma.eventSubmission.findUnique).mockResolvedValue(
			submission({ rawImageId: null, rawImage: null, sourceUrl: "https://ig.example.com/p/x", rawCaption: "https://ig.example.com/p/x" }) as never,
		);
		vi.mocked(safeFetch).mockResolvedValue(new Response("", { status: 403 }));
		await extractSubmission("sub-1");
		expect(generateObject).not.toHaveBeenCalled();
		expect(updateData()).toMatchObject({ status: "FAILED", errorNote: expect.stringMatching(/Couldn't read that link/) });
	});

	test("model call throws → FAILED with the error message", async () => {
		vi.mocked(prisma.eventSubmission.findUnique).mockResolvedValue(submission() as never);
		vi.mocked(generateObject).mockRejectedValue(new Error("gateway down"));
		await extractSubmission("sub-1");
		expect(updateData()).toEqual({ status: "FAILED", errorNote: "gateway down" });
		expect(lastReply()).toMatch(/added to review with the raw input/);
	});
});

describe("extractSubmission (screenshot crop)", () => {
	const BOX = { ymin: 100, xmin: 0, ymax: 600, xmax: 1000 };
	beforeEach(() => {
		vi.mocked(prisma.eventSubmission.findUnique).mockResolvedValue(submission() as never);
		vi.mocked(safeFetch).mockResolvedValue(new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/jpeg" } }));
	});

	test("a boxed poster is stored as a new image and replaces the submission's image", async () => {
		modelSays({ posterBox: BOX });
		vi.mocked(cropToPoster).mockResolvedValueOnce(Buffer.from([9]));
		vi.mocked(storeImage).mockResolvedValueOnce({ image: { id: "img-crop", url: "https://store.example.com/uploads/crop.jpg" } } as never);
		await extractSubmission("sub-1");
		expect(cropToPoster).toHaveBeenCalledWith(expect.any(Buffer), BOX);
		expect(storeImage).toHaveBeenCalledWith(expect.objectContaining({ contentType: "image/jpeg" }), expect.objectContaining({ folder: "poster-catcher" }));
		expect(updateData()).toMatchObject({ status: "READY", rawImageId: "img-crop" });
	});

	test("no box → the original image stays", async () => {
		modelSays({ posterBox: null });
		await extractSubmission("sub-1");
		expect(cropToPoster).not.toHaveBeenCalled();
		expect(updateData()).toMatchObject({ status: "READY", rawImageId: "img-1" });
	});

	test("a failed crop keeps the original image and still saves the extraction", async () => {
		modelSays({ posterBox: BOX });
		vi.mocked(cropToPoster).mockRejectedValueOnce(new Error("bad image"));
		await extractSubmission("sub-1");
		expect(updateData()).toMatchObject({ status: "READY", rawImageId: "img-1", title: "Pi Night" });
	});
});
