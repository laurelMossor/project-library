/**
 * The pure parts of the Poster Catcher dev scripts: the prod migration guard's set
 * comparison, and how `npm run poster:try` reads its arguments.
 */
import { describe, test, expect } from "vitest";
import { diffMigrations } from "../../scripts/lib/prod-guard";
import { classifyArg, parseArgs } from "../../scripts/poster-try";

describe("diffMigrations (prod guard)", () => {
	test("identical sets match", () => {
		expect(diffMigrations(["a", "b"], ["b", "a"])).toEqual({ missingOnProd: [], missingLocally: [] });
	});
	test("branch ahead of prod is caught", () => {
		expect(diffMigrations(["a", "b"], ["a"])).toEqual({ missingOnProd: ["b"], missingLocally: [] });
	});
	test("prod ahead of the branch is caught (the case `migrate status` misses)", () => {
		expect(diffMigrations(["a"], ["a", "c"])).toEqual({ missingOnProd: [], missingLocally: ["c"] });
	});
});

describe("poster:try arguments", () => {
	test("links, files on disk, and anything else as a submission id", () => {
		expect(classifyArg("https://www.meetup.com/x")).toEqual({ url: "https://www.meetup.com/x" });
		expect(classifyArg("package.json")).toEqual({ file: "package.json" });
		expect(classifyArg("cmabc123")).toEqual({ submissionId: "cmabc123" });
	});
	test("--caption attaches to the case before it; --model and --verbose are flags", () => {
		const parsed = parseArgs(["https://a.co/e", "--caption", "Saturday!", "cmabc123", "--model", "google/gemini-2.5-flash", "--verbose"]);
		expect(parsed.cases).toEqual([{ url: "https://a.co/e", caption: "Saturday!" }, { submissionId: "cmabc123" }]);
		expect(parsed.model).toBe("google/gemini-2.5-flash");
		expect(parsed.verbose).toBe(true);
	});
	test("--caption with no case before it is an error", () => {
		expect(() => parseArgs(["--caption", "x"])).toThrow(/after the case/);
	});
});
