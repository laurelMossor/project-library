import { type ReactNode } from "react";

/**
 * The standard white content card — a rounded, softly-elevated surface on the grey-white
 * page. Extracted from PostPageShell so detail pages can stack more than one card in the
 * same column (e.g. the main post/event card + the comments card).
 *
 * The card never crops its content, so a dropdown opened inside it can extend past its edge.
 * Instead, whatever sits flush at the top (the draft bar, a cover image) takes the card's top
 * corners itself.
 */
export function ContentCard({ children, className = "" }: { children: ReactNode; className?: string }) {
	return (
		<div className={`rounded-2xl bg-white shadow-glow [&>:first-child]:rounded-t-2xl ${className}`}>
			{children}
		</div>
	);
}
