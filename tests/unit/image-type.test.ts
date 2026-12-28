/**
 * Image type resolution. Telegram serves photos as application/octet-stream; stored with that
 * type, the model refused every forwarded poster. These pin the one owner of that decision and
 * the two download paths that use it.
 */
import { describe, test, expect, vi, afterEach } from "vitest";

vi.mock("@/lib/utils/server/safe-fetch", () => ({ safeFetch: vi.fn() }));

import { extensionForImageType, extensionOf, fileImageType, imageTypeFromExtension, resolveImageType } from "@/lib/utils/image-type";
import { downloadFile, fetchPhotoBytes, parseTelegramMessage } from "@/lib/utils/server/telegram";
import { downloadImage } from "@/lib/utils/server/poster-extract-run";
import { safeFetch } from "@/lib/utils/server/safe-fetch";

const bytes = (contentType: string) =>
	new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": contentType } });

afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});

describe("image-type", () => {
	test("a header that names an image wins, without its parameters", () => {
		expect(resolveImageType("image/png; charset=binary", "jpg")).toBe("image/png");
	});

	test("a non-image header falls back to the extension", () => {
		expect(resolveImageType("application/octet-stream", "jpg")).toBe("image/jpeg");
		expect(resolveImageType(null, ".WEBP")).toBe("image/webp");
	});

	test("neither says image → null", () => {
		expect(resolveImageType("text/html", "pdf")).toBeNull();
		expect(resolveImageType(undefined, null)).toBeNull();
		expect(imageTypeFromExtension("")).toBeNull();
	});

	test("extensionOf reads names, paths and URL paths", () => {
		expect(extensionOf("photos/file_1.JPG")).toBe("jpg");
		expect(extensionOf("/storage/v1/object/public/a.b/poster.png")).toBe("png");
		expect(extensionOf("no-extension")).toBeNull();
		expect(extensionOf(null)).toBeNull();
	});
});

describe("Telegram photo download (the prod bug)", () => {
	test("an octet-stream photo is stored as image/jpeg", async () => {
		vi.stubEnv("TELEGRAM_BOT_TOKEN", "test-token");
		vi.stubGlobal("fetch", vi.fn(async () => bytes("application/octet-stream")));
		const out = await downloadFile("photos/file_1.jpg");
		expect(out).toMatchObject({ contentType: "image/jpeg", extension: "jpg" });
	});

	test("an image sent as a file uses the type its document declares", async () => {
		const parsed = parseTelegramMessage({ message_id: 1, document: { file_id: "doc-1", mime_type: "image/png" } });
		expect(parsed).toMatchObject({ photoFileId: "doc-1", photoMimeType: "image/png" });

		vi.stubEnv("TELEGRAM_BOT_TOKEN", "test-token");
		const fetchMock = vi.fn(async (url: string) =>
			url.includes("/getFile")
				? new Response(JSON.stringify({ ok: true, result: { file_id: "doc-1", file_path: "documents/file_2" } }))
				: bytes("application/octet-stream"),
		);
		vi.stubGlobal("fetch", fetchMock);
		const out = await fetchPhotoBytes("doc-1", parsed.photoMimeType);
		expect(out?.contentType).toBe("image/png");
	});

	test("a compressed photo declares no type of its own", () => {
		const parsed = parseTelegramMessage({ message_id: 2, photo: [{ file_id: "p", width: 1, height: 1 }] });
		expect(parsed.photoMimeType).toBeNull();
	});
});

describe("og:image download", () => {
	test("an octet-stream image with a .png path is kept as png", async () => {
		vi.mocked(safeFetch).mockResolvedValue(bytes("application/octet-stream"));
		const out = await downloadImage("https://cdn.example.com/cover.png?v=2");
		expect(out).toMatchObject({ contentType: "image/png", extension: "png" });
	});

	test("something that isn't an image is still dropped", async () => {
		vi.mocked(safeFetch).mockResolvedValue(bytes("text/html"));
		expect(await downloadImage("https://cdn.example.com/page")).toBeNull();
	});
});

describe("fileImageType", () => {
	test("a known extension gives its type", () => {
		expect(fileImageType("photos/file_1.PNG")).toEqual({ extension: "png", contentType: "image/png" });
	});

	test("no extension → stored as jpg", () => {
		expect(fileImageType("blob")).toEqual({ extension: "jpg", contentType: "image/jpeg" });
	});

	test("an unknown extension keeps its name but is typed as jpeg", () => {
		expect(fileImageType("scan.tiff")).toEqual({ extension: "tiff", contentType: "image/jpeg" });
	});
});

describe("extensionForImageType", () => {
	test("jpeg is stored as jpg; other subtypes as themselves", () => {
		expect(extensionForImageType("image/jpeg")).toBe("jpg");
		expect(extensionForImageType("image/webp")).toBe("webp");
		expect(extensionForImageType("image/png; charset=binary")).toBe("png");
	});
});
