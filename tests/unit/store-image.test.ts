/**
 * storeImage: the one path from bytes to an Image row. A storage failure comes back as its own
 * error and writes no row; success stores, then records the row with the uploader.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/utils/server/prisma", () => ({ prisma: { image: { create: vi.fn() } } }));
vi.mock("@/lib/utils/server/storage", () => ({ storeImageBytes: vi.fn(), removeStoragePaths: vi.fn() }));
vi.mock("@/lib/utils/server/permission", () => ({}));

import { storeImage } from "@/lib/utils/server/image-attachment";
import { storeImageBytes } from "@/lib/utils/server/storage";
import { prisma } from "@/lib/utils/server/prisma";

const bytes = { buffer: Buffer.from([1]), contentType: "image/png", extension: "png" };

beforeEach(() => vi.clearAllMocks());

describe("storeImage", () => {
	test("stores the bytes in the folder, then records the row with the uploader", async () => {
		vi.mocked(storeImageBytes).mockResolvedValue({ imageUrl: "/uploads/a/x.png", path: "a/x.png", error: null });
		vi.mocked(prisma.image.create).mockResolvedValue({ id: "img1" } as never);

		expect(await storeImage(bytes, { folder: "a", uploadedByUserId: "u1" })).toEqual({ image: { id: "img1" } });
		expect(storeImageBytes).toHaveBeenCalledWith(bytes, "a");
		expect(prisma.image.create).toHaveBeenCalledWith({
			data: expect.objectContaining({ url: "/uploads/a/x.png", path: "a/x.png", uploadedByUserId: "u1" }),
		});
	});

	test("a storage failure passes its error through and writes no row", async () => {
		vi.mocked(storeImageBytes).mockResolvedValue({ imageUrl: null, path: null, error: "bucket missing" });

		expect(await storeImage(bytes, { folder: "a", uploadedByUserId: "u1" })).toEqual({ error: "bucket missing" });
		expect(prisma.image.create).not.toHaveBeenCalled();
	});
});
