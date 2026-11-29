"use client";

import { useCallback, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { LOGIN_WITH_CALLBACK } from "@/lib/const/routes";
import type { ActionResult } from "@/lib/types/action";
import { markProfileSync } from "@/lib/utils/profile-sync";

/**
 * The one way a component calls a Server Action. Runs it in a transition (so the
 * refreshed server props and local state land together), tracks `pending`, keeps
 * the last failure message in `error`, and sends a signed-out caller to login
 * with a callback to the current page.
 */
export function useAction<I, O>(action: (input: I) => Promise<ActionResult<O>>) {
	const router = useRouter();
	const [pending, startTransition] = useTransition();
	const [error, setError] = useState<string | null>(null);

	const run = useCallback(
		(input: I) =>
			new Promise<ActionResult<O>>((resolve) => {
				startTransition(async () => {
					// Set before the call: the refreshed tree can commit before this promise resolves.
					// Not found reads it and sends a sync that landed there to Explore.
					markProfileSync();
					// Actions never throw, but the call itself can: a tab left open across a deploy asks
					// for an action the new build doesn't have, or the request drops. Say so instead of
					// letting the click die silently.
					const result: ActionResult<O> = await action(input).catch(() => ({
						ok: false as const,
						error: "server" as const,
						message: "Couldn't reach the server. Refresh the page and try again.",
					}));
					if (result.ok) {
						setError(null);
					} else if (result.error === "unauthorized") {
						router.push(LOGIN_WITH_CALLBACK(window.location.pathname + window.location.search));
					} else {
						setError(result.message ?? "Something went wrong. Please try again.");
					}
					resolve(result);
				});
			}),
		[action, router],
	);

	const clearError = useCallback(() => setError(null), []);

	return { run, pending, error, clearError };
}

/** A ready-to-call save: one action with its input bound, or a short sequence of actions. */
export type ActionThunk = () => Promise<ActionResult<unknown>>;

const invokeThunk = (perform: ActionThunk) => perform();

/**
 * `useAction` for a control whose save isn't one fixed action: a row whose buttons each hand over a
 * different bound action, or a button that runs several actions in order. `run(thunk)` gets the same
 * transition, `pending`, `error`, and login redirect; the thunk returns the result that decides them.
 */
export function useActionThunk() {
	return useAction(invokeThunk);
}
