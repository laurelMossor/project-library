/**
 * The script safety banners: which database host they name, and which hosts count as local
 * (a local site link or database refuses or warns before a real send).
 */
import { describe, test, expect } from "vitest";
import { dbHost, isLocalHost } from "../../scripts/lib/env";

describe("isLocalHost", () => {
	test("localhost, loopback and IPv6 loopback, with or without brackets", () => {
		for (const host of ["localhost", "127.0.0.1", "::1", "[::1]"]) expect(isLocalHost(host), host).toBe(true);
	});

	test("no host counts as local; a real host doesn't", () => {
		expect(isLocalHost(null)).toBe(true);
		expect(isLocalHost("www.theprojectlibrary.com")).toBe(false);
	});

	test("a URL's IPv6 hostname is recognized", () => {
		expect(isLocalHost(new URL("http://[::1]:3000/").hostname)).toBe(true);
	});
});

describe("dbHost", () => {
	test("the host only: no credentials, no port", () => {
		expect(dbHost("postgresql://user:secret@db.example.com:5432/app")).toBe("db.example.com");
	});

	test("missing or unparseable → null", () => {
		expect(dbHost(undefined)).toBeNull();
		expect(dbHost("not a url")).toBeNull();
	});
});
