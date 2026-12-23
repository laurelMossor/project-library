/**
 * Try the local Poster Catcher extraction on real inputs. Read-only: nothing is saved,
 * no image is stored, and no Telegram message is sent.
 *
 * Usage:
 *   npm run poster:try -- https://www.meetup.com/some-event
 *   npm run poster:try -- ~/Desktop/poster.jpg --caption "Saturday at the library"
 *   npm run poster:try -- <submissionId>          # an existing submission (read from prod)
 *   npm run poster:try                            # runs every case in poster-cases.local.json
 *
 * Flags:
 *   --caption "…"   text sent along with the case before it (like a Telegram caption)
 *   --model <id>    try a different model, e.g. google/gemini-2.5-flash
 *   --verbose       also print the text handed to the model
 *
 * Needs AI_GATEWAY_API_KEY (.env). Submission ids are read from the prod DB (.env.production).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { loadEnv } from "./lib/env";
import { extensionOf, imageTypeFromExtension } from "../src/lib/utils/image-type";
import { cropToPoster, type PosterBox } from "../src/lib/utils/server/poster-crop";

export type PosterCase = { name?: string; url?: string; file?: string; submissionId?: string; caption?: string };

const CASES_FILE = "poster-cases.local.json";

function expandPath(p: string): string {
	return resolve(p.startsWith("~/") ? `${homedir()}${p.slice(1)}` : p);
}

const CROPS_DIR = ".poster-crops";

/**
 * Cut the image down to the model's poster box and write it to .poster-crops/ so you can look.
 * Returns the line to print. Local file only: nothing is stored or uploaded.
 */
async function saveCrop(
	image: URL | { buffer: Buffer; contentType: string } | null,
	box: PosterBox | null | undefined,
	n: number,
	download: (url: string) => Promise<{ buffer: Buffer } | null>,
): Promise<string> {
	if (!image) return "— (no image)";
	if (!box) return "— (model says it's already just the poster)";
	const bytes = image instanceof URL ? (await download(image.href))?.buffer : image.buffer;
	if (!bytes) return "— (couldn't download the image)";
	const cropped = await cropToPoster(bytes, box);
	const boxText = `box y ${box.ymin}–${box.ymax}, x ${box.xmin}–${box.xmax}`;
	if (!cropped) return `— (${boxText}: not worth cropping)`;
	mkdirSync(CROPS_DIR, { recursive: true });
	const out = resolve(CROPS_DIR, `${n}.jpg`);
	writeFileSync(out, cropped);
	return `${out}  (${boxText})`;
}

/** Turn one bare argument into a case: a link, an image file on disk, or a submission id. */
export function classifyArg(arg: string): PosterCase {
	if (/^https?:\/\//i.test(arg)) return { url: arg };
	if (existsSync(expandPath(arg))) return { file: arg };
	return { submissionId: arg };
}

/** Parse argv into cases plus flags. `--caption` attaches to the case right before it. */
export function parseArgs(argv: string[]): { cases: PosterCase[]; model?: string; verbose: boolean } {
	const cases: PosterCase[] = [];
	let model: string | undefined;
	let verbose = false;
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--verbose") verbose = true;
		else if (arg === "--model") model = argv[++i];
		else if (arg === "--caption") {
			const last = cases[cases.length - 1];
			if (!last) throw new Error("--caption must come after the case it belongs to.");
			last.caption = argv[++i];
		} else cases.push(classifyArg(arg));
	}
	return { cases, model, verbose };
}

function loadSavedCases(): PosterCase[] {
	const p = resolve(CASES_FILE);
	if (!existsSync(p)) {
		throw new Error(`No cases given and no ${CASES_FILE}. Copy poster-cases.example.json to ${CASES_FILE} and fill it in.`);
	}
	return JSON.parse(readFileSync(p, "utf8")) as PosterCase[];
}

function label(c: PosterCase): string {
	return c.name ?? c.url ?? c.file ?? `submission ${c.submissionId}`;
}

async function main() {
	const parsed = parseArgs(process.argv.slice(2));
	const cases = parsed.cases.length ? parsed.cases : loadSavedCases();

	// Only submission ids need a database, and those live on prod.
	loadEnv(cases.some((c) => c.submissionId) ? "production" : "development");
	if (!process.env.AI_GATEWAY_API_KEY) throw new Error("AI_GATEWAY_API_KEY is not set (.env).");

	// The SDK warns on every call about the image part shape; noise in a terminal tool.
	(globalThis as { AI_SDK_LOG_WARNINGS?: boolean }).AI_SDK_LOG_WARNINGS = false;
	const run = await import("../src/lib/utils/server/poster-extract-run");

	for (const [i, c] of cases.entries()) {
		console.log(`\n━━ ${i + 1}/${cases.length} · ${label(c)}`);
		try {
			let caption = c.caption ?? null;
			let sourceUrl: string | null = null;
			let image: URL | { buffer: Buffer; contentType: string } | null = null;
			let capturedAt = new Date();

			if (c.submissionId) {
				const { getSubmissionById } = await import("../src/lib/utils/server/event-submission");
				const row = await getSubmissionById(c.submissionId);
				if (!row) throw new Error("No submission with that id.");
				caption = c.caption ?? row.rawCaption;
				sourceUrl = row.sourceUrl;
				capturedAt = row.submittedAt;
				if (run.isAbsoluteUrl(row.rawImage?.url)) image = new URL(row.rawImage!.url);
			} else if (c.url) {
				sourceUrl = c.url;
				// A Telegram link message carries the URL in its text.
				caption = c.caption ? `${c.caption}\n${c.url}` : c.url;
			}

			if (c.file) {
				const path = expandPath(c.file);
				const contentType = imageTypeFromExtension(extensionOf(path));
				if (!contentType) throw new Error(`Unsupported image type: .${extensionOf(path) ?? "(none)"}`);
				image = { buffer: readFileSync(path), contentType };
			}

			const link = sourceUrl ? await run.fetchLinkMeta(sourceUrl) : run.NO_LINK;
			// Like intake: with no poster, a link's preview image stands in (downloaded, not stored).
			if (!image && link.ogImage) image = await run.downloadImage(link.ogImage);

			const outcome = await run.runExtraction({ caption, sourceUrl, link, image, capturedAt }, { model: parsed.model });
			const d = outcome.debug;
			console.log(
				`   inputs   image ${d.hasImage ? "yes" : "no"} · caption ${d.captionLen} chars · link text ${d.linkTextLen} chars` +
					(d.linkUnreadable ? " (link unreadable)" : ""),
			);

			if (outcome.kind === "no-input") console.log("   status   FAILED · nothing usable to extract (model skipped)");
			else if (outcome.kind === "not-found") console.log(`   status   FAILED · model found no real event (${d.model})`);
			else {
				const f = outcome.fields;
				const tz = f.eventTimezone || "America/Los_Angeles";
				const when = outcome.parsedDate
					? `${outcome.parsedDate.toLocaleString("en-US", { timeZone: tz, dateStyle: "medium", timeStyle: "short" })} ${tz} (${d.raw?.eventDate})`
					: "—";
				console.log(`   status   ${outcome.status}${outcome.errorNote ? ` · ${outcome.errorNote}` : ""} (${d.model})`);
				console.log(`   title    ${f.title ?? "—"}`);
				console.log(`   when     ${when}`);
				console.log(`   where    ${f.location ?? "—"}${f.latitude != null ? `  [${f.latitude.toFixed(4)}, ${f.longitude!.toFixed(4)}]` : ""}`);
				console.log(`   tags     ${f.tags.length ? f.tags.join(", ") : "—"}`);
				console.log(`   crop     ${await saveCrop(image, d.raw?.posterBox, i + 1, run.downloadImage)}`);
				if (parsed.verbose) console.log(`   content\n${indent(f.content ?? "—")}`);
			}
			if (parsed.verbose && d.promptText) console.log(`   prompt text\n${indent(d.promptText)}`);
		} catch (err) {
			console.log(`   error    ${err instanceof Error ? err.message : String(err)}`);
		}
		// Nominatim allows one request a second.
		if (i < cases.length - 1) await new Promise((r) => setTimeout(r, 1100));
	}
	console.log("");
	process.exit(0); // close the prisma pool if one was opened
}

function indent(s: string): string {
	return s
		.split("\n")
		.map((l) => `     │ ${l}`)
		.join("\n");
}

// Run only when executed (the tests import parseArgs/classifyArg).
if (process.argv[1]?.endsWith("poster-try.ts")) {
	main().catch((err) => {
		console.error(err instanceof Error ? err.message : err);
		process.exit(1);
	});
}
