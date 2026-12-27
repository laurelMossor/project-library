"use server";

import { authedAction, speakingAction, requireId } from "@/lib/utils/server/action";
import { DomainError } from "@/lib/utils/server/domain-error";
import { addEventHost, cancelEvent, createEvent, createEventUpdate, inviteToEvent, removeEvent, removeEventHost, removeEventInvite, updateEvent } from "@/lib/utils/server/event";
import { viewerContextFor } from "@/lib/utils/server/visibility";
import type { EventCreateData, EventUpdateData } from "@/lib/types/event";
import { draftPlacement, type DraftTarget } from "@/lib/utils/draft-placement";

/**
 * Start an empty draft — the /events/new entry point. Returns its id. It speaks as the profile the
 * session is on; `to` places it (see draftPlacement), and createEvent checks the placement.
 */
export const createDraftEventAction = speakingAction(
	async (viewer, input: DraftTarget & { as: string | null; eventTimezone?: string }): Promise<string> => {
		const to = typeof input?.to === "string" ? input.to : null;
		const placement = draftPlacement(to, viewer.actingPageId);
		if (!placement) throw new DomainError("Switch to yourself to post there.", "forbidden");
		const eventTimezone = typeof input?.eventTimezone === "string" ? input.eventTimezone : undefined;
		return createEvent(viewer.userId, { ...placement, isDraft: true, ...(eventTimezone ? { eventTimezone } : {}) });
	},
	// The caller navigates to the new draft, so there is nothing on screen to refresh.
	{ refresh: false },
);

/**
 * Create an event (a lenient draft, or a full published event). Returns its id. Takes an explicit
 * `asPageId` (checked by createEvent's placement rules): the Poster Catcher review publishes as the
 * configured events page whatever profile the operator is on. People's own drafts start from
 * createDraftEventAction, which speaks as the session's profile.
 */
export const createEventAction = authedAction(
	async (ctx, input: EventCreateData): Promise<string> => {
		if (!input || typeof input !== "object") throw new DomainError("Invalid event");
		return createEvent(ctx.userId, input);
	},
	// The caller navigates to (or continues from) the new event; nothing on screen to refresh.
	{ refresh: false },
);

/** Edit, publish, re-place, or pin an event. */
export const updateEventAction = authedAction(
	async (ctx, input: { id: string; data: EventUpdateData }) => {
		if (!input?.data || typeof input.data !== "object") throw new DomainError("Invalid event update");
		await updateEvent(await viewerContextFor(ctx), requireId(input.id, "event"), input.data);
	},
);

/**
 * Delete an event (author, or a manager of the page it lives on). No refresh: the caller
 * navigates away, and refreshing the deleted event's own page would render a 404 first.
 */
export const deleteEventAction = authedAction(
	async (ctx, input: { id: string }) => {
		await removeEvent(await viewerContextFor(ctx), requireId(input?.id, "event"));
	},
	{ refresh: false },
);

/** Post a published update on an event. Hosts only. Rate-limited like comments. */
export const postEventUpdateAction = speakingAction(
	async (viewer, input: { eventId: string; content: string; as: string | null }) => {
		const content = typeof input?.content === "string" ? input.content : "";
		await createEventUpdate(viewer, requireId(input?.eventId, "event"), { content });
	},
	{ rateLimit: { key: "event-update", maxRequests: 20, windowMs: 60 * 1000 } },
);

/** Cancel a published event. Final. Hosts, plus moderators of the page it's posted to. */
export const cancelEventAction = authedAction(
	async (ctx, input: { id: string }) => {
		await cancelEvent(await viewerContextFor(ctx), requireId(input?.id, "event"));
	},
);

/** Add a co-host. The person gets an Events-category notification. */
export const addEventHostAction = authedAction(
	async (ctx, input: { eventId: string; userId: string }) => {
		await addEventHost(await viewerContextFor(ctx), requireId(input?.eventId, "event"), requireId(input?.userId, "user"));
	},
);

/** Remove a co-host, or remove yourself. The last personal host cannot leave. */
export const removeEventHostAction = authedAction(
	async (ctx, input: { eventId: string; userId: string }) => {
		await removeEventHost(await viewerContextFor(ctx), requireId(input?.eventId, "event"), requireId(input?.userId, "user"));
	},
);

export const inviteToEventAction = authedAction(
	async (ctx, input: { eventId: string; userId?: string; email?: string }) => {
		await inviteToEvent(await viewerContextFor(ctx), requireId(input?.eventId, "event"), {
			userId: typeof input?.userId === "string" ? input.userId : undefined,
			email: typeof input?.email === "string" ? input.email : undefined,
		});
	},
);

export const removeEventInviteAction = authedAction(
	async (ctx, input: { eventId: string; inviteId: string }) => {
		await removeEventInvite(await viewerContextFor(ctx), requireId(input?.eventId, "event"), requireId(input?.inviteId, "invite"));
	},
);
