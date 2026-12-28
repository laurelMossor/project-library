#!/usr/bin/env tsx
/**
 * Claude Code PostToolUse hook (Edit|Write|MultiEdit): after an edit to src/**\/*.ts(x), report any
 * helper the edited file declares that another file under src/ already declares. Exit 2 sends the
 * message back to Claude; anything else (not a src file, unreadable input) exits 0 silently.
 *
 * The repo root is the nearest folder above the file with a package.json, so an edit inside a
 * worktree is checked against that worktree's own src.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { findDuplicateHelpers } from "../lib/duplicate-helpers";

function repoRoot(file: string): string | null {
	for (let dir = dirname(file); dir !== dirname(dir); dir = dirname(dir)) {
		if (existsSync(join(dir, "package.json"))) return dir;
	}
	return null;
}

function editedFile(): string | null {
	try {
		const input = JSON.parse(readFileSync(0, "utf8"));
		return input?.tool_input?.file_path ?? input?.tool_response?.filePath ?? null;
	} catch {
		return null;
	}
}

const file = editedFile();
const root = file && /\.(ts|tsx)$/.test(file) ? repoRoot(file) : null;
if (!file || !root || !relative(root, file).split(sep).join("/").startsWith("src/")) process.exit(0);

const duplicates = findDuplicateHelpers(root, [file]);
if (duplicates.length === 0) process.exit(0);

const rel = relative(root, file).split(sep).join("/");
const lines = duplicates.map(({ name, declarations }) => {
	const elsewhere = declarations.filter((d) => d.file !== rel).map((d) => `${d.file}:${d.line}`).join(", ");
	return `- \`${name}\` already exists at ${elsewhere}`;
});
console.error(
	`${rel} declares a helper that already exists:\n${lines.join("\n")}\n` +
		"Import the existing one (export it if it's private; move it to src/lib/utils or src/lib/const if it's pure). " +
		"Don't rename a copy to dodge this check. See \"Reuse before you write\" in docs/guidance/PROJECT_GUIDELINES.md.",
);
process.exit(2);
