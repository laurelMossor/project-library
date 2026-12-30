"use client";

import Link, { useLinkStatus } from "next/link";

type PaginationControlsProps = {
	/** Counted from page 1. There is no total: pages go by bookmark, and nothing is counted. */
	currentPage: number;
	/** Null on the first page. */
	previousHref: string | null;
	/** Null on the last page. */
	nextHref: string | null;
};

const buttonClass = "px-4 py-2 border border-warm-grey rounded hover:bg-grey-white transition-colors";
const disabledClass = "px-4 py-2 border border-warm-grey rounded opacity-50 cursor-not-allowed";

/** Shows a clicked page link as waiting until the next page lands. */
function PendingLabel({ label }: { label: string }) {
	const { pending } = useLinkStatus();
	return <span className={pending ? "opacity-60" : undefined}>{label}</span>;
}

function PageLink({ href, label }: { href: string | null; label: string }) {
	if (!href) {
		return <span className={disabledClass} aria-disabled="true" aria-label={`${label} page`}>{label}</span>;
	}
	// The collection scrolls its own top into view; the default would jump above a profile's header.
	return (
		<Link href={href} scroll={false} className={buttonClass} aria-label={`${label} page`}>
			<PendingLabel label={label} />
		</Link>
	);
}

/** Previous / Next as links, so Back returns to the last page and a page can be shared. */
export function PaginationControls({ currentPage, previousHref, nextHref }: PaginationControlsProps) {
	if (!previousHref && !nextHref) return null;
	return (
		<div className="flex items-center justify-center gap-4 mt-8 py-4">
			<PageLink href={previousHref} label="Previous" />
			<span className="text-sm text-warm-grey">Page {currentPage}</span>
			<PageLink href={nextHref} label="Next" />
		</div>
	);
}
