/**
 * The Telegram intake: an allowed sender's photo is stored as the Poster Catcher author's image
 * and staged as a submission. With no author configured, the photo is never downloaded and the
 * submission says why.
 */
import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("next/server", async (importOriginal) => ({
	...(await importOriginal<typeof import("next/server")>()),
	after: vi.fn(),
}));
vi.mock("@/lib/utils/server/telegram", () => ({
	verifyWebhookSecret: vi.fn(() => true),
	isAllowedSender: vi.fn(() => true),
	fetchPhotoBytes: vi.fn(),
	sendTelegramMessage: vi.fn(),
	parseTelegramMessage: vi.fn(() => ({ caption: "Pi night", sourceUrl: null, photoFileId: "f1", photoMimeType: "image/jpeg" })),
}));
vi.mock("@/lib/utils/server/image-attachment", () => ({ storeImage: vi.fn(), attachImage: vi.fn() }));
vi.mock("@/lib/utils/server/prisma", () => ({ prisma: { eventSubmission: { create: vi.fn(async () => ({ id: "sub-1" })) } } }));
vi.mock("@/lib/utils/server/poster-extract", () => ({ extractSubmission: vi.fn() }));

import { POST } from "@/app/api/telegram/webhook/route";
import { fetchPhotoBytes } from "@/lib/utils/server/telegram";
import { storeImage } from "@/lib/utils/server/image-attachment";
import { prisma } from "@/lib/utils/server/prisma";

const update = () =>
	new Request("http://localhost/api/telegram/webhook", {
		method: "POST",
		body: JSON.stringify({ message: { from: { id: 7 }, chat: { id: 7 }, photo: [] } }),
	});
const staged = () => vi.mocked(prisma.eventSubmission.create).mock.calls.at(-1)![0].data;

beforeEach(() => {
	vi.clearAllMocks();
	process.env.POSTER_CATCHER_AUTHOR_USER_ID = "author-1";
});
afterEach(() => {
	delete process.env.POSTER_CATCHER_AUTHOR_USER_ID;
});

describe("POST /api/telegram/webhook", () => {
	test("a photo is stored as the author's poster and staged with the submission", async () => {
		const bytes = { buffer: Buffer.from([1]), contentType: "image/jpeg", extension: "jpg" };
		vi.mocked(fetchPhotoBytes).mockResolvedValue(bytes);
		vi.mocked(storeImage).mockResolvedValue({ image: { id: "img-1" } } as never);

		const res = await POST(update());

		expect(res.status).toBe(200);
		expect(storeImage).toHaveBeenCalledWith(bytes, { folder: "poster-catcher", uploadedByUserId: "author-1" });
		expect(staged()).toMatchObject({ status: "PENDING", submitterTelegramId: "7", rawImageId: "img-1", errorNote: null });
	});

	test("no author configured → the photo isn't downloaded and the note says why", async () => {
		delete process.env.POSTER_CATCHER_AUTHOR_USER_ID;

		await POST(update());

		expect(fetchPhotoBytes).not.toHaveBeenCalled();
		expect(staged()).toMatchObject({ rawImageId: null, errorNote: "POSTER_CATCHER_AUTHOR_USER_ID unset — poster not stored" });
	});

	test("a failed upload keeps the storage error in the note", async () => {
		vi.mocked(fetchPhotoBytes).mockResolvedValue({ buffer: Buffer.from([1]), contentType: "image/jpeg", extension: "jpg" });
		vi.mocked(storeImage).mockResolvedValue({ error: "bucket missing" });

		await POST(update());

		expect(staged()).toMatchObject({ rawImageId: null, errorNote: "Poster upload failed: bucket missing" });
	});

	test("a photo Telegram won't hand over → staged with the download note", async () => {
		vi.mocked(fetchPhotoBytes).mockResolvedValue(null);

		await POST(update());

		expect(storeImage).not.toHaveBeenCalled();
		expect(staged()).toMatchObject({ rawImageId: null, errorNote: "Could not download poster from Telegram" });
	});
});
