/**
 * The duplicate-helper check (CI and the edit hook): a helper name declared in two files under
 * src/ is reported, Next.js's own names and default exports aren't, and `files` scopes the report
 * to what an edit declared.
 */
import { describe, test, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findDuplicateHelpers } from "../../scripts/lib/duplicate-helpers";

let root: string;
const write = (rel: string, text: string) => {
	const full = join(root, rel);
	mkdirSync(join(full, ".."), { recursive: true });
	writeFileSync(full, text);
	return full;
};

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "dup-helpers-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("findDuplicateHelpers", () => {
	test("a function in one file and an arrow const in another are the same name", () => {
		write("src/lib/validations.ts", "export function parseNumber(v: unknown) { return Number(v); }\n");
		write("src/lib/utils/server/event.ts", "const parseNumber = (v: unknown) => Number(v);\n");
		expect(findDuplicateHelpers(root)).toEqual([
			{
				name: "parseNumber",
				declarations: [
					{ name: "parseNumber", file: "src/lib/utils/server/event.ts", line: 1 },
					{ name: "parseNumber", file: "src/lib/validations.ts", line: 1 },
				],
			},
		]);
	});

	test("route handlers, metadata and default exports don't count", () => {
		for (const route of ["a", "b"]) {
			write(`src/app/${route}/route.ts`, "export async function GET() {}\nexport async function generateMetadata() {}\n");
			write(`src/app/${route}/page.tsx`, "export default function Page() { return null; }\n");
		}
		expect(findDuplicateHelpers(root)).toEqual([]);
	});

	test("non-function consts, nested functions and src/app/dev don't count", () => {
		write("src/a.ts", "export const LIMIT = 100;\nfunction outer() { function inner() {} }\n");
		write("src/b.ts", "export const LIMIT = 50;\nfunction inner() {}\n");
		write("src/app/dev/scratch.ts", "function outer() {}\n");
		expect(findDuplicateHelpers(root)).toEqual([]);
	});

	test("with files, only names those files declare are reported", () => {
		write("src/a.ts", "function toDate() {}\nfunction chunk() {}\n");
		write("src/b.ts", "function toDate() {}\n");
		const c = write("src/c.ts", "function chunk() {}\n");
		expect(findDuplicateHelpers(root, [c]).map((d) => d.name)).toEqual(["chunk"]);
	});
});
