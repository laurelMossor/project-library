import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { cropRect, cropToPoster } from "@/lib/utils/server/poster-crop";

describe("cropRect", () => {
	it("turns a 0–1000 box into pixels", () => {
		expect(cropRect({ ymin: 100, xmin: 0, ymax: 600, xmax: 1000 }, 600, 1200)).toEqual({ left: 0, top: 120, width: 600, height: 600 });
	});

	it("skips a box that is nearly the whole image (already just the poster)", () => {
		expect(cropRect({ ymin: 20, xmin: 20, ymax: 980, xmax: 980 }, 600, 1200)).toBeNull();
	});

	it("skips a tiny box (a misread)", () => {
		expect(cropRect({ ymin: 0, xmin: 0, ymax: 200, xmax: 200 }, 600, 1200)).toBeNull();
	});

	it("skips no box, an inverted box, and an empty image", () => {
		expect(cropRect(null, 600, 1200)).toBeNull();
		expect(cropRect({ ymin: 600, xmin: 0, ymax: 100, xmax: 1000 }, 600, 1200)).toBeNull();
		expect(cropRect({ ymin: 100, xmin: 0, ymax: 600, xmax: 1000 }, 0, 0)).toBeNull();
	});

	it("clamps a box that runs past the edges", () => {
		expect(cropRect({ ymin: -50, xmin: -10, ymax: 500, xmax: 1100 }, 1000, 1000)).toEqual({ left: 0, top: 0, width: 1000, height: 500 });
	});
});

describe("cropToPoster", () => {
	it("returns a JPEG of the boxed region", async () => {
		const src = await sharp({ create: { width: 200, height: 400, channels: 3, background: "#fff" } }).png().toBuffer();
		const out = await cropToPoster(src, { ymin: 250, xmin: 0, ymax: 750, xmax: 1000 });
		const meta = await sharp(out!).metadata();
		expect([meta.format, meta.width, meta.height]).toEqual(["jpeg", 200, 200]);
	});

	it("returns null when cropping wouldn't help", async () => {
		const src = await sharp({ create: { width: 200, height: 400, channels: 3, background: "#fff" } }).png().toBuffer();
		expect(await cropToPoster(src, null)).toBeNull();
	});
});
