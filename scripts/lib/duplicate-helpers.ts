/**
 * Finds helper names declared in more than one file under src/. A second `parseNumber` almost
 * always means the first one wasn't found (or was private) and got copied. Used by
 * `npm run check:duplicates` (CI) and the Claude Code edit hook.
 *
 * Counted: top-level `function x()` and `const x = () => …` / `const x = function …`, exported or
 * not. Not counted: default exports and Next.js's own names (route handlers, metadata), which
 * every route file declares by design. src/app/dev is a scratch area and is skipped.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import ts from "typescript";

const NEXT_NAMES = new Set([
	"GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS",
	"generateMetadata", "generateStaticParams", "generateViewport",
]);
const SKIPPED_DIRS = [join("src", "app", "dev")];

export type HelperDeclaration = { name: string; file: string; line: number };
export type DuplicateHelper = { name: string; declarations: HelperDeclaration[] };

function sourceFiles(dir: string, root: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		const rel = relative(root, full);
		if (entry.isDirectory()) {
			if (entry.name === "node_modules" || SKIPPED_DIRS.includes(rel)) continue;
			out.push(...sourceFiles(full, root));
		} else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) {
			out.push(full);
		}
	}
	return out;
}

function isDefaultExport(node: ts.Node): boolean {
	return !!ts.getModifiers(node as ts.HasModifiers)?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
}

function isFunctionValue(init: ts.Expression | undefined): boolean {
	return !!init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init));
}

/** The helper functions one file declares at its top level. */
export function declaredHelpers(file: string, text: string, root: string): HelperDeclaration[] {
	const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
	const rel = relative(root, file).split(sep).join("/");
	const found: HelperDeclaration[] = [];
	const add = (name: string, node: ts.Node) => {
		if (NEXT_NAMES.has(name)) return;
		found.push({ name, file: rel, line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1 });
	};
	for (const statement of source.statements) {
		if (ts.isFunctionDeclaration(statement) && statement.name && !isDefaultExport(statement)) {
			add(statement.name.text, statement);
		} else if (ts.isVariableStatement(statement)) {
			for (const decl of statement.declarationList.declarations) {
				if (ts.isIdentifier(decl.name) && isFunctionValue(decl.initializer)) add(decl.name.text, decl);
			}
		}
	}
	return found;
}

/**
 * Names declared in two or more files under `<root>/src`. With `files`, only the names those
 * files declare are reported (still compared against all of src), so an edit hook flags just
 * what the edit added.
 */
export function findDuplicateHelpers(root: string, files?: string[]): DuplicateHelper[] {
	const byName = new Map<string, HelperDeclaration[]>();
	for (const file of sourceFiles(join(root, "src"), root)) {
		for (const decl of declaredHelpers(file, readFileSync(file, "utf8"), root)) {
			const list = byName.get(decl.name) ?? [];
			list.push(decl);
			byName.set(decl.name, list);
		}
	}
	const scope = files?.map((f) => relative(root, f).split(sep).join("/"));
	const duplicates: DuplicateHelper[] = [];
	for (const [name, declarations] of byName) {
		const inFiles = new Set(declarations.map((d) => d.file));
		if (inFiles.size < 2) continue;
		if (scope && !declarations.some((d) => scope.includes(d.file))) continue;
		duplicates.push({ name, declarations });
	}
	return duplicates.sort((a, b) => a.name.localeCompare(b.name));
}
