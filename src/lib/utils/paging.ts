/** How many cards a collection shows a page. */
export const COLLECTION_PAGE_SIZE = 12;

/** One row a page will show, before its card is loaded. */
export type RowRef = { table: "post" | "event"; id: string };

/** One run of a collection's order (pinned, upcoming, ended…): how many rows it has, and a slice of them. */
export type Segment = {
	count: () => Promise<number>;
	take: (skip: number, take: number) => Promise<RowRef[]>;
};

/**
 * One page across segments read in sequence. Counts every segment, clamps `page` to
 * `1..totalPages` (an old link past the end shows the last page), then takes from each segment
 * in turn until the page is full.
 */
export async function pageAcross(
	segments: Segment[],
	page: number,
	size: number,
): Promise<{ refs: RowRef[]; page: number; totalPages: number }> {
	const counts = await Promise.all(segments.map((s) => s.count()));
	const total = counts.reduce((sum, n) => sum + n, 0);
	const totalPages = Math.max(1, Math.ceil(total / size));
	const clamped = Math.min(Math.max(1, Math.floor(page)), totalPages);

	const refs: RowRef[] = [];
	let offset = (clamped - 1) * size;
	for (let i = 0; i < segments.length && refs.length < size; i++) {
		if (offset >= counts[i]) {
			offset -= counts[i];
			continue;
		}
		const want = Math.min(size - refs.length, counts[i] - offset);
		refs.push(...(await segments[i].take(offset, want)));
		offset = 0;
	}
	return { refs, page: clamped, totalPages };
}
