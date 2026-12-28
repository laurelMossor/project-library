#!/usr/bin/env tsx
/**
 * CI guard: no helper name is declared in two files under src/ (see scripts/lib/duplicate-helpers.ts).
 * A hit means import the existing one (export it if it's private), not rename the copy.
 *
 *   npm run check:duplicates                    # all of src
 *   npm run check:duplicates -- --files a.ts    # only names those files declare
 */
import { findDuplicateHelpers } from "./lib/duplicate-helpers";

const args = process.argv.slice(2);
const filesAt = args.indexOf("--files");
const files = filesAt >= 0 ? args.slice(filesAt + 1) : undefined;

const duplicates = findDuplicateHelpers(process.cwd(), files);
if (duplicates.length === 0) {
	console.log("✓ No helper is declared in more than one file under src/.");
	process.exit(0);
}

console.error(`\n✗ ${duplicates.length} helper name(s) are declared in more than one file:\n`);
for (const { name, declarations } of duplicates) {
	console.error(`  ${name}`);
	for (const d of declarations) console.error(`    ${d.file}:${d.line}`);
}
console.error(
	"\nKeep one and import it everywhere: export it if it's private, and move it to a pure module" +
		" (src/lib/utils or src/lib/const) if it's pure. Don't rename a copy to get past this check.\n",
);
process.exit(1);
