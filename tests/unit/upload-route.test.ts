// @vitest-environment node
// (jsdom's File and FormData can't be read back by Node's Request.formData().)
/**
 * POST /api/upload: the client can't choose where a file goes or what extension it gets.
 * Storage and the image checks are real; only the session and the Image row are mocked.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));
vi.mock("@/lib/utils/server/image-attachment", () => ({ storeImage: vi.fn() }));

import { POST } from "@/app/api/upload/route";
import { getSessionContext } from "@/lib/utils/server/session";
import { storeImage } from "@/lib/utils/server/image-attachment";

function upload(query: string, name: string, type: string) {
	const formData = new FormData();
	formData.append("file", new File([new Uint8Array([1, 2, 3])], name, { type }));
	return POST(new Request(`http://localhost/api/upload${query}`, { method: "POST", body: formData }));
}

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(getSessionContext).mockResolvedValue({ userId: "u1" } as never);
	vi.mocked(storeImage).mockResolvedValue({ image: { id: "img1", url: "/uploads/x", path: "avatars/x.png" } } as never);
});

describe("POST /api/upload", () => {
	test("refuses a folder outside the app's own", async () => {
		const res = await upload("?folder=../../src", "x.png", "image/png");
		expect(res.status).toBe(400);
		expect((await res.json()).error).toBe("Unknown upload folder");
		expect(storeImage).not.toHaveBeenCalled();
	});

	test("refuses a missing folder", async () => {
		const res = await upload("", "x.png", "image/png");
		expect(res.status).toBe(400);
		expect(storeImage).not.toHaveBeenCalled();
	});

	test("the checked type sets the extension, not the file name", async () => {
		const res = await upload("?folder=avatars", "x.html", "image/png");
		expect(res.status).toBe(201);
		expect(storeImage).toHaveBeenCalledWith(
			expect.objectContaining({ extension: "png", contentType: "image/png" }),
			{ folder: "avatars", uploadedByUserId: "u1" },
		);
	});

	test("refuses a file that isn't an allowed image type", async () => {
		const res = await upload("?folder=avatars", "x.html", "text/html");
		expect(res.status).toBe(400);
		expect(storeImage).not.toHaveBeenCalled();
	});
});
