// Pure: split a list into runs of at most `size` (email batches, bulk writes).

export function chunk<T>(items: readonly T[], size: number): T[][] {
	if (size < 1) throw new Error("chunk size must be at least 1");
	const out: T[][] = [];
	for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
	return out;
}
