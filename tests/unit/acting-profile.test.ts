/**
 * The acting-profile cookie. Another user's value is ignored, a malformed value is ignored,
 * and it is a session cookie (no maxAge).
 */
import { describe, test, expect, vi, beforeEach } from "vitest";

const jar = {
	value: undefined as string | undefined,
	set: vi.fn((name: string, value: string, opts: { maxAge?: number }) => {
		jar.value = value;
		jar.opts = opts;
	}),
	get: vi.fn(() => (jar.value === undefined ? undefined : { value: jar.value })),
	delete: vi.fn(() => { jar.value = undefined; }),
	opts: undefined as { maxAge?: number } | undefined,
};

vi.mock("next/headers", () => ({ cookies: vi.fn(async () => jar) }));

import { readActingPageId, writeActingPage } from "@/lib/utils/server/acting-profile";

beforeEach(() => {
	jar.value = undefined;
	jar.opts = undefined;
	vi.clearAllMocks();
});

describe("acting profile cookie", () => {
	test("another user's cookie is ignored", async () => {
		jar.value = "sam:page-1";
		expect(await readActingPageId("alice")).toBeNull();
	});

	test("a malformed value is ignored", async () => {
		jar.value = "nocolon";
		expect(await readActingPageId("alice")).toBeNull();
		jar.value = ":page-1";
		expect(await readActingPageId("alice")).toBeNull();
	});

	test("your own page is returned", async () => {
		jar.value = "alice:page-1";
		expect(await readActingPageId("alice")).toBe("page-1");
	});

	test("writing a page sets no maxAge", async () => {
		await writeActingPage("alice", "page-1");
		expect(jar.set).toHaveBeenCalledWith("acting_page", "alice:page-1", expect.not.objectContaining({ maxAge: expect.anything() }));
		expect(jar.opts?.maxAge).toBeUndefined();
	});

	test("null deletes the cookie", async () => {
		jar.value = "alice:page-1";
		await writeActingPage("alice", null);
		expect(jar.delete).toHaveBeenCalled();
		expect(await readActingPageId("alice")).toBeNull();
	});
});
