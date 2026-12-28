"use client";

import { Suspense, useEffect, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useActiveProfile } from "@/lib/contexts/ActiveProfileContext";
import { useAction } from "@/lib/hooks/useAction";
import { NEW_IN_PARAM } from "@/lib/const/routes";
import { markProfileSync } from "@/lib/utils/profile-sync";
import type { DraftTarget } from "@/lib/utils/draft-placement";
import type { ActionResult } from "@/lib/types/action";
import { detectBrowserTimezone } from "@/lib/utils/datetime";

type Props = {
	/**
	 * Creates an empty draft speaking as the session's profile and returns its id. `to` is the
	 * collection it was started from (the server decides the placement — see draftPlacement).
	 */
	create: (input: DraftTarget & { as: string | null; eventTimezone?: string }) => Promise<ActionResult<string>>;
	/** Where the new draft is edited inline. */
	detailHref: (id: string) => string;
	/** Names the draft while it's created ("Creating your event..."). */
	noun: "post" | "event";
	/** Send this browser's timezone, so a new event's times start in it. */
	sendBrowserTimezone?: boolean;
};

/**
 * The /posts/new and /events/new entry point: create a draft as the profile this tab shows,
 * then replace this page with the draft's own page — the detail page IS the creation surface.
 */
export function CreateDraftRedirect(props: Props) {
	return (
		<Suspense fallback={<Shell>{null}</Shell>}>
			<CreateDraft {...props} />
		</Suspense>
	);
}

function CreateDraft({ create, detailHref, noun, sendBrowserTimezone = false }: Props) {
	const router = useRouter();
	const to = useSearchParams().get(NEW_IN_PARAM);
	const { activePageId } = useActiveProfile();
	const { run, error } = useAction(create);

	// The placement a draft was last created for. React's dev double-invoke (and any re-render
	// that re-runs the effect with the same inputs) must not create a second, orphaned draft.
	const createdFor = useRef<string | null>(null);

	useEffect(() => {
		const key = `${activePageId ?? ""}|${to ?? ""}`;
		if (createdFor.current === key) return;
		createdFor.current = key;
		run({
			to,
			as: activePageId,
			...(sendBrowserTimezone ? { eventTimezone: detectBrowserTimezone() } : {}),
		}).then((result) => {
			if (!result.ok) return;
			// Mark the draft's own page, so a draft the browsing profile can't see opens Explore.
			markProfileSync(detailHref(result.data));
			router.replace(detailHref(result.data));
		});
		// Re-create only when the acting identity or target collection changes.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [activePageId, to]);

	return (
		<Shell>
			{error ? (
				<div className="text-center space-y-4">
					<p className="text-alert-red">{error}</p>
					<button
						type="button"
						onClick={() => router.back()}
						className="text-sm font-medium text-gray-500 underline underline-offset-2"
					>
						Go back
					</button>
				</div>
			) : (
				<p className="text-gray-500">Creating your {noun}...</p>
			)}
		</Shell>
	);
}

function Shell({ children }: { children: React.ReactNode }) {
	return (
		<main className="flex min-h-screen items-center justify-center bg-slate-50 px-4">{children}</main>
	);
}
