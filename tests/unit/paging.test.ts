import { describe, test, expect } from "vitest";
import { listPaging } from "@/lib/utils/paging";

const page = (query: string) => listPaging(new URLSearchParams(query));

describe("listPaging", () => {
	test("50 a page by default, and for a blank or bad limit", () => {
		expect(page("")).toEqual({ limit: 50 });
		expect(page("limit=")).toEqual({ limit: 50 });
		expect(page("limit=abc")).toEqual({ limit: 50 });
		expect(page("limit=0")).toEqual({ limit: 50 });
	});

	test("at most 100 a page", () => {
		expect(page("limit=500").limit).toBe(100);
	});

	test("fractions are floored, so the database never sees one", () => {
		expect(page("limit=1.5&offset=2.7")).toEqual({ limit: 1, offset: 2 });
	});

	test("a negative or blank offset is dropped", () => {
		expect(page("offset=-1")).toEqual({ limit: 50 });
		expect(page("offset=")).toEqual({ limit: 50 });
	});

	test("search passes through, blank is none", () => {
		expect(page("search=zines").search).toBe("zines");
		expect(page("search=").search).toBeUndefined();
	});
});
