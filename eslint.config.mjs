import { readdirSync } from "node:fs";
import tseslint from "@typescript-eslint/eslint-plugin";
import tsparser from "@typescript-eslint/parser";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";

const VISIBILITY = "/^(LISTED|UNLISTED|FOLLOWERS_ONLY)$/";
const visibilityMessage = "Don't compare visibilities. Use CONTENT_VISIBILITY or a helper in src/lib/const/content-visibility.ts, or whereVisibleTo in visibility.ts.";
const visibilityRules = [
	{
		selector: `BinaryExpression[operator=/^[!=]==?$/][right.value=${VISIBILITY}], BinaryExpression[operator=/^[!=]==?$/][left.value=${VISIBILITY}]`,
		message: visibilityMessage,
	},
	{
		selector: "BinaryExpression > MemberExpression[object.name='ContentVisibility']",
		message: visibilityMessage,
	},
];

// Roles are data too: the sets and predicates live in src/lib/const/roles.ts and permission.ts.
const roleRules = [
	{
		selector: "BinaryExpression > MemberExpression[object.name='PermissionRole']",
		message: "Don't compare roles. Use a set or predicate from src/lib/const/roles.ts, or a helper in permission.ts.",
	},
];

// App paths come from src/lib/const/routes.ts. The segments are read from src/app so a new route
// folder is covered without editing this list (route groups count by their children; dynamic,
// private and api folders don't).
const appSegments = (dir) =>
	readdirSync(dir, { withFileTypes: true })
		.filter((e) => e.isDirectory() && !/^[[_.]/.test(e.name) && e.name !== "api")
		.flatMap((e) => (e.name.startsWith("(") ? appSegments(`${dir}/${e.name}`) : [e.name]));
// esquery ends a regex at its first "/", so the slash is written \x2F.
const APP_PATH = `/^\\x2F(${appSegments("src/app").join("|")})(\\x2F|\\?|$)/`;
const routeMessage = "Use a path constant or builder from src/lib/const/routes.ts.";
const routeRules = [
	{ selector: `Literal[value=${APP_PATH}]`, message: routeMessage },
	{ selector: `TemplateElement[value.raw=${APP_PATH}]`, message: routeMessage },
];

// Re-exports hide where a thing lives, so the next person can't find it and writes another.
const reexportMessage = "No re-exports: import from where it's declared, or move it there.";
const reexportRules = [
	{ selector: "ExportAllDeclaration", message: reexportMessage },
	{ selector: "ExportNamedDeclaration[source]", message: reexportMessage },
	{ selector: "ExportNamedDeclaration[source=null][declaration=null]", message: reexportMessage },
	{
		selector: "ExportNamedDeclaration > TSTypeAliasDeclaration[typeAnnotation.type='TSTypeReference']:not([typeAnnotation.typeArguments])",
		message: "No alias re-exports (`export type A = B`): use B.",
	},
];

const mutatingFetchRule = {
	selector: "Property[key.name='method'][value.value=/^(POST|PATCH|PUT|DELETE)$/i]",
	message: "Save through a Server Action in src/lib/actions (see PROJECT_GUIDELINES 'Data & saves'), not a client fetch.",
};

// A later no-restricted-syntax replaces an earlier one, so every block lists all the sets it keeps.
const restrict = (...sets) => ({ "no-restricted-syntax": ["error", ...sets.flat()] });
const UI_FILES = ["src/app/**", "src/lib/components/**", "src/lib/hooks/**", "src/lib/contexts/**"];

export default [
	{
		ignores: [".next/**", "node_modules/**", "out/**", "build/**", "public/**", "*.config.*"],
	},
	{
		files: ["**/*.{js,jsx,ts,tsx}"],
		languageOptions: {
			parser: tsparser,
			parserOptions: {
				ecmaVersion: "latest",
				sourceType: "module",
				ecmaFeatures: {
					jsx: true,
				},
			},
		},
		plugins: {
			"@typescript-eslint": tseslint,
			react,
			"react-hooks": reactHooks,
		},
		settings: {
			react: {
				version: "detect",
			},
		},
		rules: {
			// Basic rules
			"no-unused-vars": "off",
			"@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
			"no-console": "warn",
			"react/react-in-jsx-scope": "off", // Not needed in Next.js
			"react-hooks/rules-of-hooks": "error",
			"react-hooks/exhaustive-deps": "warn",
		},
	},
	// Server-side code: console.error/log is intentional structured logging
	{
		files: [
			"src/app/api/**",
			"src/lib/utils/server/**",
			"src/lib/auth.ts",
			"src/proxy.ts",
			"scripts/**",
			"tests/**",
		],
		rules: {
			"no-console": "off",
		},
	},
	// Prisma lives in the query layer (src/lib/utils/server). Everything else calls a util there.
	{
		files: ["src/**"],
		ignores: ["src/lib/utils/server/**"],
		rules: {
			"no-restricted-imports": [
				"error",
				{
					patterns: [
						{
							group: ["@/lib/utils/server/prisma", "**/utils/server/prisma"],
							message: "Put the query in a src/lib/utils/server util and call that.",
						},
					],
				},
			],
		},
	},
	// Visibilities, roles and app paths are data; re-exports hide owners.
	{
		files: ["src/**"],
		rules: restrict(visibilityRules, roleRules, routeRules, reexportRules),
	},
	// UI saves go through Server Actions (src/lib/actions, built on authedAction/publicAction),
	// never a client fetch with a mutating method. Covers all UI code; route handlers are the
	// HTTP surface for outside callers. The one sanctioned client POST, the multipart image
	// upload, lives in src/lib/utils/image-client.ts.
	{
		files: UI_FILES,
		ignores: ["src/app/api/**"],
		rules: restrict([mutatingFetchRule], visibilityRules, roleRules, routeRules, reexportRules),
	},
	// The owners of each rule are exempt from that rule only.
	{
		files: ["src/lib/const/content-visibility.ts", "src/lib/utils/server/visibility.ts"],
		rules: restrict(roleRules, routeRules, reexportRules),
	},
	{
		files: ["src/lib/const/roles.ts", "src/lib/utils/server/permission.ts"],
		rules: restrict(visibilityRules, routeRules, reexportRules),
	},
	{
		files: ["src/lib/const/routes.ts", "src/proxy.ts"],
		rules: restrict(visibilityRules, roleRules, reexportRules),
	},
];
