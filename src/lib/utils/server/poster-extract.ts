// ⚠️ SERVER-ONLY: Poster Catcher extraction — saving and replying
//
// Runs as post-response work (Next.js `after()`) from the Telegram webhook, so intake
// stays fast. The extraction itself (link read, model call, date gate, geocode) lives in
// poster-extract-run.ts, which never writes. This file adds everything that does: adopting
// a link's og:image as the poster, saving the outcome on the EventSubmission, and replying
// to the sender on Telegram.

import fs from "node:fs";
import { sendTelegramMessage } from "./telegram";
import { localStorageFile, type ImageBytes } from "./storage";
import { getSubmissionForExtraction, saveExtractionOutcome, storePosterImage } from "./event-submission";
import { absoluteUrl } from "./url";
import { ADMIN_SUBMISSIONS } from "../../const/routes";
import { fileImageType } from "../image-type";
import { downloadImage, fetchLinkMeta, imageBuffer, isAbsoluteUrl, runExtraction, NO_LINK } from "./poster-extract-run";
import { cropToPoster, type PosterBox } from "./poster-crop";

/** A dev upload (relative /uploads/ path) read from disk, so local runs still show the model the poster. */
function localImageBytes(storagePath: string | null | undefined): ImageBytes | null {
	const file = storagePath ? localStorageFile(storagePath) : null;
	if (!file) return null;
	return { buffer: fs.readFileSync(file), ...fileImageType(file) };
}

/**
 * Crop the image to the model's poster box and store it as a new Image. Returns its id, or null
 * when there's nothing to crop or anything fails (the full image stays: cropping is best-effort).
 */
async function storeCrop(image: URL | ImageBytes | null, box: PosterBox | null | undefined): Promise<string | null> {
	if (!image || !box) return null;
	try {
		const stored = await storePosterImage(async () => {
			const bytes = await imageBuffer(image);
			const cropped = bytes ? await cropToPoster(bytes, box) : null;
			return cropped ? { buffer: cropped, contentType: "image/jpeg", extension: "jpg" } : null;
		});
		if (!stored || !("image" in stored)) return null;
		console.log("[poster-extract] cropped to poster", { box, imageId: stored.image.id });
		return stored.image.id;
	} catch (err) {
		console.error("[poster-extract] crop failed, keeping the full image:", err instanceof Error ? err.message : err);
		return null;
	}
}

/**
 * Extract structured event fields for a captured submission and persist the outcome.
 * Idempotent-ish: always overwrites the extracted fields + status. Safe to re-run.
 */
export async function extractSubmission(submissionId: string): Promise<void> {
	const submission = await getSubmissionForExtraction(submissionId);
	if (!submission) return;

	const reply = (text: string) => sendTelegramMessage(submission.submitterTelegramId, text);

	// Guard: no gateway key → don't throw, mark NEEDS_FIX so the operator can hand-fill.
	if (!process.env.AI_GATEWAY_API_KEY) {
		await saveExtractionOutcome(submissionId, {
			status: "NEEDS_FIX",
			errorNote: "AI extraction unavailable (no gateway key) — fill fields manually in review.",
		});
		await reply("Saved to review. Automatic extraction is off, so add the details manually.");
		return;
	}

	try {
		const link = submission.sourceUrl ? await fetchLinkMeta(submission.sourceUrl) : NO_LINK;

		// If we have no poster yet but the link exposed a social-preview image, adopt it as the
		// poster — this is how link submissions (Eventbrite etc.) get an image. Best-effort;
		// attributed to the Poster Catcher author account so approve can attach it.
		let rawImageId = submission.rawImageId;
		let imageUrl: string | null = submission.rawImage?.url ?? null;
		let imageBytes: ImageBytes | null = null;
		const ogImage = link.ogImage;
		if (!rawImageId && ogImage) {
			let fetched: ImageBytes | null = null;
			const stored = await storePosterImage(async () => (fetched = await downloadImage(ogImage)));
			if (stored && "image" in stored) {
				rawImageId = stored.image.id;
				imageUrl = stored.image.url;
				imageBytes = fetched;
			}
		}

		// The model gets the stored URL when it's fetchable (prod: Supabase). In dev the URL is a
		// relative /uploads/ path the hosted model can't reach, so send the bytes instead.
		const image = isAbsoluteUrl(imageUrl)
			? new URL(imageUrl)
			: (imageBytes ?? localImageBytes(submission.rawImage?.path));

		const outcome = await runExtraction({
			caption: submission.rawCaption,
			sourceUrl: submission.sourceUrl,
			link,
			image,
			capturedAt: submission.submittedAt,
		});
		const { debug } = outcome;

		if (outcome.kind === "no-input") {
			console.log("[poster-extract] no usable input", {
				submissionId,
				sourceUrl: submission.sourceUrl,
				hasImage: debug.hasImage,
				linkUnreadable: debug.linkUnreadable,
			});
			await saveExtractionOutcome(submissionId, {
				status: "FAILED",
				rawImageId,
				errorNote: submission.sourceUrl
					? "Couldn't read that link (it may require login). Forward the poster image or paste the event details."
					: "Nothing to extract. Forward a poster image, a public link, or a text description.",
			});
			await reply("⚠️ Couldn't read that one — forward the poster image or the event details and I'll try again.");
			return;
		}

		console.log("[poster-extract] extracting", {
			submissionId,
			hasImage: debug.hasImage,
			imageFromOgTag: !submission.rawImage && !!rawImageId,
			linkTextLen: debug.linkTextLen,
			captionLen: debug.captionLen,
			sourceUrl: submission.sourceUrl,
			// Preview of the exact text handed to the model — the fastest way to see if the
			// caption/poster details actually made it into the prompt.
			textPreview: debug.promptText?.slice(0, 500),
		});
		console.log("[poster-extract] result", { submissionId, ...debug.raw });

		if (outcome.kind === "not-found") {
			await saveExtractionOutcome(submissionId, {
				status: "FAILED",
				rawImageId,
				errorNote: "Couldn't find a real event in that. Forward a clearer poster or the event details.",
			});
			await reply("⚠️ I couldn't find a real event in that one — try a clearer poster or the details.");
			return;
		}

		// A screenshot: swap in just the poster artwork as the submission's image. The model
		// already read the full screenshot (caption text included), and extraction runs once.
		const cropped = await storeCrop(image, debug.raw?.posterBox);
		if (cropped) rawImageId = cropped;

		const { status, fields, errorNote, parsedDate } = outcome;
		await saveExtractionOutcome(submissionId, { status, rawImageId, ...fields, errorNote });

		const reviewLink = `[Open review →](${absoluteUrl(ADMIN_SUBMISSIONS)})`;
		if (status === "READY") {
			const when = parsedDate ? parsedDate.toDateString() : "";
			await reply(`Got it — *${fields.title ?? "Untitled event"}${when ? `, ${when}` : ""}* ✅ Added to review.\n${reviewLink}`);
		} else {
			await reply(`⚠️ ${errorNote} Added to review.\n${reviewLink}`);
		}
	} catch (err) {
		// Note: this path doesn't record an og:image adopted above (rawImageId), same as before the split.
		console.error("[poster-extract] extraction failed:", err);
		await saveExtractionOutcome(submissionId, {
			status: "FAILED",
			errorNote: err instanceof Error ? err.message : "Extraction failed.",
		});
		await reply("⚠️ Couldn't read that one — added to review with the raw input.");
	}
}
