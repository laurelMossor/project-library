import type { RsvpCountSummary } from "@/lib/types/rsvp";

export function RsvpCounts({ counts }: { counts: RsvpCountSummary }) {
	if (counts.total === 0 && counts.capacity == null) return null;

	const parts: string[] = [];
	if (counts.capacity != null) {
		if (counts.spotsLeft === 0) {
			parts.push("Full");
			if (counts.waitlist > 0) parts.push(`${counts.waitlist} waiting`);
		} else {
			if (counts.goingTotal > 0) {
				const goingLabel =
					counts.guests > 0
						? `${counts.goingTotal} going (incl. ${counts.guests} guest${counts.guests === 1 ? "" : "s"})`
						: `${counts.goingTotal} going`;
				parts.push(goingLabel);
			}
			parts.push(`${counts.spotsLeft} ${counts.spotsLeft === 1 ? "spot" : "spots"} left`);
		}
	} else if (counts.goingTotal > 0) {
		const goingLabel =
			counts.guests > 0
				? `${counts.goingTotal} going (incl. ${counts.guests} guest${counts.guests === 1 ? "" : "s"})`
				: `${counts.goingTotal} going`;
		parts.push(goingLabel);
	}
	if (counts.maybe > 0) parts.push(`${counts.maybe} maybe`);

	if (parts.length === 0) return null;

	return (
		<p className="text-sm font-medium text-moss-green">
			{parts.join(" · ")}
		</p>
	);
}
