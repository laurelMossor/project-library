import { parseNumber } from "@/lib/validations";

export type ListPaging = { search?: string; limit: number; offset?: number };

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

/** A list's search and page from its query string: whole numbers, at most 100 a page, 50 by default. */
export function listPaging(params: URLSearchParams): ListPaging {
	const limit = parseNumber(params.get("limit"));
	const offset = parseNumber(params.get("offset"));
	const whole = (n: number | null) => (n === null ? null : Math.floor(n));
	const wholeLimit = whole(limit);
	const wholeOffset = whole(offset);
	return {
		search: params.get("search") || undefined,
		limit: wholeLimit !== null && wholeLimit > 0 ? Math.min(wholeLimit, MAX_LIMIT) : DEFAULT_LIMIT,
		...(wholeOffset !== null && wholeOffset >= 0 ? { offset: wholeOffset } : {}),
	};
}
