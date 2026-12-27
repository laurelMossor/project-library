"use client";

import { useEffect, useState, type ReactNode } from "react";
import { XCircleIcon } from "@/lib/components/icons/icons";

/** Strip colors. Shared with other full-width strips (the save bar's error) so they match. */
export const NOTICE_TONES = {
	info: { bar: "bg-blue-50 border-blue-200", text: "text-blue-800" },
	error: { bar: "bg-red-50 border-red-200", text: "text-red-800" },
} as const;

/**
 * A full-width strip under the nav. Hides itself after `durationMs` (10 seconds) or when dismissed.
 * `durationMs={null}` stays up until dismissed. `error` is announced immediately; `info` politely.
 */
export function Notice({
	tone = "info",
	children,
	durationMs = 10_000,
}: {
	tone?: keyof typeof NOTICE_TONES;
	children: ReactNode;
	durationMs?: number | null;
}) {
	const [visible, setVisible] = useState(true);
	const colors = NOTICE_TONES[tone];

	useEffect(() => {
		if (durationMs == null) return;
		const timer = setTimeout(() => setVisible(false), durationMs);
		return () => clearTimeout(timer);
	}, [durationMs]);

	if (!visible) return null;

	return (
		<div role={tone === "error" ? "alert" : "status"} className={`${colors.bar} border-b px-4 py-2`}>
			<div className="max-w-7xl mx-auto flex items-center justify-between gap-3">
				<span className={`text-sm ${colors.text}`}>{children}</span>
				<button
					type="button"
					onClick={() => setVisible(false)}
					className={`${colors.text} hover:opacity-70 transition-opacity`}
					aria-label="Dismiss"
				>
					<XCircleIcon className="w-4 h-4" />
				</button>
			</div>
		</div>
	);
}
