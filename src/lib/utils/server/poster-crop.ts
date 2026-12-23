// ⚠️ SERVER-ONLY: crop a screenshot down to the poster artwork the model boxed.
//
// The model reports `posterBox` in 0–1000 coordinates. `cropRect` turns that into pixels and
// says no when cropping wouldn't help (no box, a nonsense box, or one that's nearly the whole
// image). `cropToPoster` does the cut with sharp.

import sharp from "sharp";

export type PosterBox = { ymin: number; xmin: number; ymax: number; xmax: number };
export type PixelRect = { left: number; top: number; width: number; height: number };

/** Skip the crop when the box keeps at least this share of the image: it's already just the poster. */
const MIN_AREA_SAVED = 0.15;
/** Ignore boxes smaller than this share of the image: almost certainly a misread. */
const MIN_AREA_KEPT = 0.1;

export function cropRect(box: PosterBox | null | undefined, width: number, height: number): PixelRect | null {
	if (!box || width <= 0 || height <= 0) return null;
	const clamp = (v: number) => Math.min(1000, Math.max(0, v));
	const [x0, x1] = [clamp(box.xmin), clamp(box.xmax)];
	const [y0, y1] = [clamp(box.ymin), clamp(box.ymax)];
	if (![x0, x1, y0, y1].every(Number.isFinite) || x1 <= x0 || y1 <= y0) return null;

	const share = ((x1 - x0) / 1000) * ((y1 - y0) / 1000);
	if (share > 1 - MIN_AREA_SAVED || share < MIN_AREA_KEPT) return null;

	const left = Math.round((x0 / 1000) * width);
	const top = Math.round((y0 / 1000) * height);
	const right = Math.round((x1 / 1000) * width);
	const bottom = Math.round((y1 / 1000) * height);
	return { left, top, width: right - left, height: bottom - top };
}

/** The cropped JPEG, or null when the box says cropping wouldn't help. */
export async function cropToPoster(buffer: Buffer, box: PosterBox | null | undefined): Promise<Buffer | null> {
	const { width, height } = await sharp(buffer).rotate().metadata();
	const rect = cropRect(box, width ?? 0, height ?? 0);
	if (!rect) return null;
	return sharp(buffer).rotate().extract(rect).jpeg({ quality: 90 }).toBuffer();
}
