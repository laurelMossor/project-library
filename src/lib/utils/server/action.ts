// ⚠️ SERVER-ONLY: the one entrypoint every Server Action is built on.
//
// A `"use server"` file exports `authedAction(...)` / `publicAction(...)` results.
// The wrapper owns the cross-cutting steps, so an action body is only
// "check input → call the server util":
//   session → rate limit → handler → DomainError mapping → refresh()
// refresh() runs on success, and also when a DomainError sets `refresh`
// because the refusal still changed stored state.
//
// Server Actions are public HTTP endpoints: anyone can call them with any
// arguments. Handlers validate their input and throw DomainError to refuse.

import { headers } from "next/headers";
import { refresh } from "next/cache";
import type { ActionResult } from "@/lib/types/action";
import { getSessionContext, type SessionContext } from "./session";
import type { ViewerContext } from "./visibility";
import { isRateLimited, type RateLimitOptions } from "./rate-limit";
import { DomainError } from "./domain-error";

type ActionOptions = {
	/**
	 * Per-client limit. `key` is the limit's name (e.g. "comment-create"); `message`
	 * replaces the generic "Too many requests" copy shown when it trips.
	 */
	rateLimit?: { key: string; message?: string } & RateLimitOptions;
	/**
	 * Re-render the current page from the server after success (default true),
	 * so every server-rendered value on screen reflects the change.
	 */
	refresh?: boolean;
};

async function run<C, I, O>(
	ctx: C,
	input: I,
	handler: (ctx: C, input: I) => Promise<O>,
	options: ActionOptions,
): Promise<ActionResult<O>> {
	try {
		if (options.rateLimit) {
			const { key, message = "Too many requests. Please try again later.", ...limit } = options.rateLimit;
			if (await isRateLimited(await headers(), key, limit)) {
				return { ok: false, error: "rate_limited", message };
			}
		}
		const data = await handler(ctx, input);
		if (options.refresh !== false) refresh();
		return { ok: true, data };
	} catch (err) {
		if (err instanceof DomainError) {
			// A refusal normally leaves the screen alone. Refresh anyway when the
			// refusal changed stored state, so a deleted row doesn't linger.
			if (err.refresh) refresh();
			return { ok: false, error: err.code, message: err.message };
		}
		console.error("[action] unexpected error:", err);
		return { ok: false, error: "server", message: "Something went wrong. Please try again." };
	}
}

/** Action input guard: a non-empty id string, else an `invalid` refusal naming `what`. */
export function requireId(id: unknown, what: string): string {
	if (typeof id !== "string" || !id) throw new DomainError(`Invalid ${what}`);
	return id;
}

/** An action that requires a signed-in user. */
export function authedAction<I, O = void>(
	handler: (ctx: SessionContext, input: I) => Promise<O>,
	options: ActionOptions = {},
): (input: I) => Promise<ActionResult<O>> {
	return async (input) => {
		const ctx = await getSessionContext();
		if (!ctx) return { ok: false, error: "unauthorized", message: "Please log in to continue." };
		return run(ctx, input, handler, options);
	};
}

/** An action anyone may call (signed in or not), e.g. an RSVP or an auth flow. */
export function publicAction<I, O = void>(
	handler: (ctx: SessionContext | null, input: I) => Promise<O>,
	options: ActionOptions = {},
): (input: I) => Promise<ActionResult<O>> {
	return async (input) => run(await getSessionContext(), input, handler, options);
}

const UNKNOWN_SPEAKER = "Couldn't tell which profile to post as. Try again.";
const NO_PERMISSION = "You don't have permission to post as this profile.";

/**
 * An action that speaks as the profile the tab shows (`as`), not the browsing profile in the
 * cookie. A page is used only when this person may act as it; otherwise nothing is written and
 * the page refreshes so the tab syncs. A missing `as` is an unknown speaker, so nothing is
 * written either. Null means the person themselves.
 */
export function speakingAction<I extends { as: string | null }, O = void>(
	handler: (viewer: ViewerContext & { userId: string }, input: I) => Promise<O>,
	options: ActionOptions = {},
): (input: I) => Promise<ActionResult<O>> {
	return async (input) => {
		const ctx = await getSessionContext();
		if (!ctx) return { ok: false, error: "unauthorized", message: "Please log in to continue." };
		// Imported here so this module doesn't pull the database in for every action.
		const { actingViewer, viewerFor } = await import("./visibility");
		return run(ctx, input, async (session, value) => {
			if (!value || value.as === undefined) throw new DomainError(UNKNOWN_SPEAKER, "invalid", { refresh: true });
			const viewer = value.as === null ? await viewerFor(session.userId, null) : await actingViewer(session.userId, value.as);
			if (!viewer?.userId) throw new DomainError(NO_PERMISSION, "forbidden", { refresh: true });
			return handler(viewer as ViewerContext & { userId: string }, value);
		}, options);
	};
}
