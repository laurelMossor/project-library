// ⚠️ SERVER-ONLY: This file uses prisma (database client)
// Do not import this in client components! Only use in API routes, server components, or "use server" functions.

import { AttachmentTarget, NotificationObject, PermissionRole, ResourceType } from "@prisma/client";
import { assertStatusTransition } from "./content-status";
import { notifyPageActivity } from "./content-activity";
import { prisma } from "./prisma";
import { EventItem, type EventCreateData, type EventHostList, type EventInviteItem } from "../../types/event";
import { DomainError } from "./domain-error";
import {
	canEditContent,
	canModerateContent,
	contentAuthority,
	getResourcePermissions,
	getSuccessorAdminIds,
	grantPermission,
	lockAdminChanges,
	revokeAllForResource,
	revokePermission,
	wouldRemoveLastAdmin,
} from "./permission";
import { resolveContentPlacement, speakerRef } from "./content-placement";
import { createPost } from "./post";
import { lockEventRsvps } from "./rsvp";
import { notifyEventAttendees } from "./event-news";
import { eventNoticeWorthyChange, hasEnded, needsCancelBeforeDelete, notEndedWhere, shouldClearEventReminder } from "@/lib/utils/event-time";
import { absoluteUrl } from "./url";
import { EVENT_DETAIL } from "@/lib/const/routes";
import { after } from "next/server";
import { sendEventInviteEmails } from "./email/emails";
import { EMAIL_INVITE_DAILY_CAP } from "@/lib/const/email-invites";
import { getUserDisplayName } from "@/lib/types/user";
import { ATTENDEE_STATUSES } from "@/lib/const/rsvp";
import { isDeepStrictEqual } from "node:util";
import { removeStoragePaths } from "./storage";
import { isValidCoordinate, isValidTimezone, normalizeEmail, validateEmail, validateEventPublishable, validateEventTimes } from "@/lib/validations";
import { logAction } from "./log";
import { eventWithUserFields, eventCollectionFields, EventCollectionRow, EventFromQuery, publicPageEmbedFields, toCollectionMeta } from "./fields";
import { publicUserEmbedFields } from "./user";
import { getImagesForTarget, getImagesForTargetsBatch, detachAllForTargets } from "./image-attachment";
import { COLLECTION_TYPES } from "@/lib/types/collection";
import type { ImageItem } from "@/lib/types/image";
import type { ViewerContext } from "./visibility";
import { collectionOf, lockContentSetting, requireViewableEvent, whereVisibleTo } from "./visibility";
import { decideContentChange, parseContentChange, profilePostedOn, saveContentChange, type ContentItem, type EventText } from "./content-changes";
import { emitActivity, type EntityRef } from "./activity";
import { withCanPin } from "./pin";
import { limitTier, whoIsSpeaking } from "@/lib/const/content-visibility";
import type { Prisma } from "@prisma/client";
import type { CardUser } from "@/lib/types/card";

/** Transform Prisma query result to EventItem */
function toEventItem(event: EventFromQuery, images: ImageItem[]): EventItem {
	return {
		...event,
		type: COLLECTION_TYPES.EVENT,
		images,
	};
}

/** Rows from an `eventCollectionFields` query as cards: images, update and comment counts. */
export async function toCollectionEvents(rows: EventCollectionRow[]): Promise<EventItem[]> {
	const imagesMap = await getImagesForTargetsBatch("EVENT", rows.map((row) => row.id));
	return rows.map(({ _count, updates, ...event }) => ({
		...toEventItem(event, imagesMap.get(event.id) || []),
		...toCollectionMeta({ _count, updates }),
	}));
}

/** One event, already gated, with its images. Null when it's missing or this viewer can't open it. */
export async function getEventVisibleTo(id: string, viewer: ViewerContext): Promise<EventItem | null> {
	const event = await prisma.event.findFirst({
		where: whereVisibleTo(viewer, { id }, "event"),
		select: eventWithUserFields,
	});
	if (!event) return null;
	const images = await getImagesForTarget("EVENT", id);
	return toEventItem(event, images);
}

/** A profile's events: what belongs there, and what this viewer may see. */
export async function getEvents(profile: EntityRef, viewer: ViewerContext): Promise<EventItem[]> {
	const events = await prisma.event.findMany({
		where: collectionOf(profile, viewer, {}, "event"),
		select: eventCollectionFields,
		orderBy: { createdAt: "desc" },
	});
	const scope = profile.type === "PAGE" ? { pageId: profile.id } : { userId: profile.id };
	return withCanPin(await toCollectionEvents(events), viewer.userId, scope, viewer);
}

export type MyEvents = { hosting: EventItem[]; invited: EventItem[]; going: EventItem[] };

/**
 * The profile's own events: what it hosts, is invited to, and is going to. Upcoming only, except
 * drafts it hosts. Not `collectionOf`: that is scoped to the profile's own content, so it misses
 * events it co-hosts or attends.
 */
export async function getMyEvents(viewer: ViewerContext, now = new Date()): Promise<MyEvents> {
	const me = viewer.ownUserIds; // Empty while acting as a page: pages don't RSVP or get invited.
	const hostedBy = viewer.actingPageId
		? { asPageId: viewer.actingPageId }
		: { id: { in: viewer.hostedEventIds } };
	const upcoming = notEndedWhere(now);
	const guestOf = (relation: Prisma.EventWhereInput): Prisma.EventWhereInput =>
		({ status: "PUBLISHED", ...relation, AND: [upcoming, { NOT: hostedBy }] });
	const orderBy = { eventDateTime: "asc" as const };
	const answered = { userId: { in: me }, status: { in: [...ATTENDEE_STATUSES] } };

	const [hosting, going, invited] = await Promise.all([
		prisma.event.findMany({
			where: whereVisibleTo(viewer, { AND: [hostedBy, { OR: [{ status: "DRAFT" as const }, upcoming] }] }, "event"),
			select: eventCollectionFields,
			orderBy,
		}),
		me.length === 0 ? [] : prisma.event.findMany({
			where: whereVisibleTo(viewer, guestOf({ rsvps: { some: answered } }), "event"),
			select: { ...eventCollectionFields, rsvps: { where: answered, select: { status: true }, take: 1 } },
			orderBy,
		}),
		me.length === 0 ? [] : prisma.event.findMany({
			where: whereVisibleTo(viewer, guestOf({ invites: { some: { userId: { in: me } } }, rsvps: { none: { userId: { in: me } } } }), "event"),
			select: eventCollectionFields,
			orderBy,
		}),
	]);

	const [hostingCards, goingCards, invitedCards] = await Promise.all([
		toCollectionEvents(hosting),
		toCollectionEvents(going.map(({ rsvps: _rsvps, ...event }) => event)),
		toCollectionEvents(invited),
	]);
	return {
		// Hosting it means being able to edit it, which is what shows the card's Unlisted label.
		hosting: hostingCards.map((event) => ({ ...event, canEdit: true })),
		going: goingCards.map((event, i) => ({ ...event, viewerRsvp: going[i].rsvps[0]?.status })),
		invited: invitedCards,
	};
}

function parseNumber(value: unknown): number | null {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string") {
		const parsed = Number(value);
		return Number.isFinite(parsed) ? parsed : null;
	}
	return null;
}

function parseEndDate(value: EventCreateData["eventEndDateTime"]): Date | null {
	if (value === undefined || value === null || value === "") return null;
	const date = value instanceof Date ? value : new Date(value);
	if (Number.isNaN(date.getTime())) throw new DomainError("Event end must be a valid date");
	return date;
}

/**
 * Create an event — the single write path for event creation. A draft is lenient (blank
 * fields, default date a week out, but a pin must be a valid pair); otherwise the full
 * create validation applies and it's born PUBLISHED. Returns the new event's id.
 */
export async function createEvent(userId: string, data: EventCreateData): Promise<string> {
	const { title, content, eventDateTime, eventEndDateTime, eventTimezone, location, latitude, longitude, tags, topics, isDraft, pageId, asPageId, showOnAuthorProfile } = data;

	const placement = await resolveContentPlacement(userId, { asPageId, pageId, showOnAuthorProfile });
	const cleanTags = tags?.map((tag) => String(tag).trim()).filter(Boolean) ?? [];
	const parsedLatitude = parseNumber(latitude);
	const parsedLongitude = parseNumber(longitude);
	const parsedEnd = parseEndDate(eventEndDateTime);

	if (eventTimezone && !isValidTimezone(eventTimezone)) throw new DomainError("Invalid timezone");

	let fields: { title: string; content: string; eventDateTime: Date; location: string };
	if (isDraft) {
		// A lenient draft still shouldn't store a garbage pin.
		if ((parsedLatitude !== null || parsedLongitude !== null)
			&& !(parsedLatitude !== null && parsedLongitude !== null && isValidCoordinate(parsedLatitude, parsedLongitude))) {
			throw new DomainError("Invalid event coordinates");
		}
		fields = {
			title: (title || "").trim(),
			content: (content || "").trim(),
			eventDateTime: eventDateTime ? new Date(eventDateTime) : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
			location: (location || "").trim(),
		};
	} else {
		const parsedDateTime = eventDateTime ? new Date(eventDateTime) : null;
		if (!parsedDateTime || isNaN(parsedDateTime.getTime())) throw new DomainError("Event date is required and must be valid");
		const validation = validateEventPublishable({
			title: title ?? "",
			content: content ?? "",
			eventDateTime: parsedDateTime,
			eventEndDateTime: parsedEnd,
			eventTimezone: eventTimezone ?? undefined,
			location: location ?? "",
			latitude: parsedLatitude ?? undefined,
			longitude: parsedLongitude ?? undefined,
			tags: cleanTags,
		});
		if (!validation.valid) throw new DomainError(validation.error ?? "Invalid event data");
		fields = { title: (title ?? "").trim(), content: (content ?? "").trim(), eventDateTime: parsedDateTime, location: (location ?? "").trim() };
	}

	const times = validateEventTimes(fields.eventDateTime, parsedEnd);
	if (!times.valid) throw new DomainError(times.error ?? "Invalid event times");

	// It may be born published, so it takes the setting under the same lock a setting change holds.
	const event = await prisma.$transaction(async (tx) => {
		const { contentVisibility } = await lockContentSetting(tx, profilePostedOn({ userId, pageId: placement.pageId }));
		const created = await tx.event.create({
			data: {
				userId,
				pageId: placement.pageId,
				asPageId: placement.asPageId,
				showOnAuthorProfile: placement.showOnAuthorProfile,
				...fields,
				eventEndDateTime: parsedEnd,
				eventTimezone: eventTimezone || null,
				latitude: parsedLatitude,
				longitude: parsedLongitude,
				tags: cleanTags,
				topics: Array.isArray(topics) ? topics : [],
				contentVisibility,
				status: isDraft ? "DRAFT" : "PUBLISHED",
			},
			select: { id: true },
		});
		if (!placement.asPageId) {
			await grantPermission(userId, created.id, ResourceType.EVENT, PermissionRole.ADMIN, tx);
		}
		return created;
	});
	logAction("event.created", userId, { eventId: event.id, status: isDraft ? "DRAFT" : "PUBLISHED" });
	if (assertStatusTransition(null, isDraft ? "DRAFT" : "PUBLISHED").publishes) {
		await notifyPageActivity(NotificationObject.EVENT, { id: event.id, userId, ...placement, isUpdateOrReply: false }, userId);
	}
	return event.id;
}

const editableEventSelect = {
	id: true, userId: true, pageId: true, asPageId: true, showOnAuthorProfile: true,
	status: true, contentVisibility: true, pinnedAt: true, cancelledAt: true,
	title: true, content: true, tags: true, topics: true,
	eventDateTime: true, eventEndDateTime: true, eventTimezone: true, location: true, latitude: true, longitude: true, capacity: true,
} as const;

/** The event a save may change, or null when this viewer can't open it. */
export async function getEditableEvent(id: string, viewer: ViewerContext): Promise<ContentItem<EventText> | null> {
	const row = await prisma.event.findFirst({ where: whereVisibleTo(viewer, { id }, "event"), select: editableEventSelect });
	if (!row) return null;
	return {
		id: row.id,
		kind: "event",
		userId: row.userId,
		pageId: row.pageId,
		asPageId: row.asPageId,
		showOnAuthorProfile: row.showOnAuthorProfile,
		isUpdateOrReply: false,
		status: row.status,
		parentStatus: null,
		contentVisibility: row.contentVisibility,
		pinnedAt: row.pinnedAt,
		cancelledAt: row.cancelledAt,
		text: {
			title: row.title, content: row.content, tags: row.tags, topics: row.topics,
			eventDateTime: row.eventDateTime, eventEndDateTime: row.eventEndDateTime, eventTimezone: row.eventTimezone,
			location: row.location, latitude: row.latitude, longitude: row.longitude, capacity: row.capacity,
		},
	};
}

/** Update an event as the viewer. Not viewable → not found. The shared save writes only what changed. */
export async function updateEvent(viewer: ViewerContext & { userId: string }, id: string, input: unknown): Promise<void> {
	const current = await getEditableEvent(id, viewer);
	if (!current) throw new DomainError("Event not found", "not_found");
	const { change, text } = parseContentChange<EventText>("event", input);
	const next = await decideContentChange(viewer.userId, current, change, text);
	if (current.cancelledAt) {
		const pinOnly = next.pinnedAt !== current.pinnedAt
			&& current.status === next.status
			&& current.pageId === next.pageId
			&& current.asPageId === next.asPageId
			&& current.showOnAuthorProfile === next.showOnAuthorProfile
			&& current.contentVisibility === next.contentVisibility
			&& isDeepStrictEqual(current.text, next.text);
		if (!pinOnly) throw new DomainError("This event was cancelled");
	}
	await saveContentChange(current, next, viewer.userId);

	const start = current.text.eventDateTime;
	const live = current.status === "PUBLISHED"
		&& !current.cancelledAt
		&& !!start
		&& !hasEnded(start, current.text.eventEndDateTime);
	const beforeCap = current.text.capacity ?? null;
	const afterCap = next.text.capacity !== undefined ? next.text.capacity : beforeCap;
	if ((beforeCap != null && (afterCap == null || afterCap > beforeCap))) {
		const { promoteAfterCapacityChange } = await import("./rsvp");
		await promoteAfterCapacityChange(id);
	}

	const nextStart = next.text.eventDateTime ?? start;
	if (start && nextStart && new Date(start).getTime() !== new Date(nextStart).getTime()
		&& shouldClearEventReminder(nextStart)) {
		await prisma.event.update({ where: { id }, data: { reminderSentAt: null } });
	}

	if (live && start && eventNoticeWorthyChange(
		{ eventDateTime: start, eventEndDateTime: current.text.eventEndDateTime, location: current.text.location ?? "" },
		{ eventDateTime: nextStart ?? start, eventEndDateTime: next.text.eventEndDateTime ?? current.text.eventEndDateTime, location: next.text.location ?? current.text.location ?? "" },
	)) {
		await notifyEventAttendees("event.changed", id, speakerRef(viewer.userId, viewer.actingPageId), { authorUserId: viewer.userId });
	}
}

/**
 * Post a published update on a published event. Hosts only. Notifies attendees after the save.
 */
export async function createEventUpdate(
	viewer: ViewerContext & { userId: string },
	eventId: string,
	input: { content: string; title?: string },
) {
	const event = await requireViewableEvent(eventId, viewer);
	if (!event) throw new DomainError("Event not found", "not_found");
	if (!(await canEditContent(viewer.userId, contentAuthority({ ...event, eventId: event.id })))) {
		throw new DomainError("You can only add updates to your own events", "forbidden");
	}
	const content = input.content?.trim() ?? "";
	if (!content) throw new DomainError("Content is required and cannot be empty");
	const post = await createPost(viewer.userId, {
		eventId,
		content,
		title: input.title,
		pageId: event.pageId,
		asPageId: event.asPageId,
		showOnAuthorProfile: event.showOnAuthorProfile,
	});
	await notifyEventAttendees(
		"event.update",
		eventId,
		speakerRef(viewer.userId, viewer.actingPageId ?? event.asPageId),
		{ authorUserId: viewer.userId, body: content },
	);
	return post;
}

/**
 * Cancel a published event. Final. Hosts and moderators of the page it's posted to.
 */
export async function cancelEvent(viewer: ViewerContext & { userId: string }, id: string): Promise<void> {
	const existing = await requireViewableEvent(id, viewer);
	if (!existing) throw new DomainError("Event not found", "not_found");
	if (!(await canModerateContent(viewer.userId, contentAuthority({ ...existing, eventId: existing.id })))) {
		throw new DomainError("You can only cancel events you can moderate", "forbidden");
	}
	await prisma.$transaction(async (tx) => {
		await lockEventRsvps(id, tx);
		const row = await tx.event.findUnique({
			where: { id },
			select: { status: true, cancelledAt: true, eventDateTime: true, eventEndDateTime: true },
		});
		if (!row || row.status !== "PUBLISHED") throw new DomainError("Only a published event can be cancelled");
		if (row.cancelledAt) throw new DomainError("This event is already cancelled");
		if (hasEnded(row.eventDateTime, row.eventEndDateTime)) throw new DomainError("This event has ended");
		await tx.event.update({ where: { id }, data: { cancelledAt: new Date() } });
	});
	await notifyEventAttendees(
		"event.cancelled",
		id,
		speakerRef(viewer.userId, viewer.actingPageId),
		{ authorUserId: viewer.userId },
	);
	logAction("event.cancelled", viewer.userId, { eventId: id });
}

/** Delete an event as the viewer: not viewable → not_found, then moderation rights; then its photo blobs. */
export async function removeEvent(viewer: ViewerContext & { userId: string }, id: string): Promise<void> {
	const existing = await requireViewableEvent(id, viewer);
	if (!existing) throw new DomainError("Event not found", "not_found");
	if (!(await canModerateContent(viewer.userId, contentAuthority({ ...existing, eventId: existing.id })))) {
		throw new DomainError("You can only delete your own events", "forbidden");
	}
	await removeStoragePaths(await deleteEvent(id));
}

/**
 * Delete an event and return storage paths to remove after commit.
 * Update posts cascade with the event, but their photos are POST attachments
 * with no foreign key, so they are detached here too. Blobs stay until the caller
 * removes the returned paths, so a failed delete does not drop the photos.
 * `removeEvent` authorizes first.
 */
export async function deleteEvent(id: string): Promise<string[]> {
	return prisma.$transaction(async (tx) => {
		await lockEventRsvps(id, tx);
		const row = await tx.event.findUnique({
			where: { id },
			select: { status: true, cancelledAt: true, eventDateTime: true, eventEndDateTime: true },
		});
		const attendeeCount = await tx.rsvp.count({
			where: { eventId: id, status: { in: [...ATTENDEE_STATUSES] } },
		});
		if (row && needsCancelBeforeDelete({ ...row, attendeeCount })) {
			throw new DomainError("People have RSVPed. Cancel the event so they're told, then delete it.");
		}
		const posts = await tx.post.findMany({ where: { eventId: id }, select: { id: true } });
		const paths = await detachAllForTargets(
			[
				{ type: AttachmentTarget.EVENT, targetId: id },
				...posts.map((post) => ({ type: AttachmentTarget.POST, targetId: post.id })),
			],
			tx,
		);
		await revokeAllForResource(id, tx, ResourceType.EVENT);
		await tx.event.delete({ where: { id } });
		return paths;
	}, { timeout: 30_000, maxWait: 10_000 });
}

/**
 * Openable to this viewer, and they host it. Missing / hidden → not_found (never 403).
 * Then the edit check, so a visible event they don't host is still forbidden.
 */
async function requireHostedEvent(
	viewer: ViewerContext & { userId: string },
	eventId: string,
	forbidden: string,
) {
	const event = await requireViewableEvent(eventId, viewer);
	if (!event) throw new DomainError("Event not found", "not_found");
	if (!(await canEditContent(viewer.userId, contentAuthority({ ...event, eventId: event.id })))) {
		throw new DomainError(forbidden, "forbidden");
	}
	return event;
}

/** Move a personal event onto a remaining host's profile, narrowing visibility if needed. */
export async function passPersonalEventTo(
	eventId: string,
	successorUserId: string,
	tx: Prisma.TransactionClient,
): Promise<void> {
	const event = await tx.event.findUnique({
		where: { id: eventId },
		select: { userId: true, asPageId: true, pageId: true, contentVisibility: true },
	});
	if (!event || event.asPageId) return;
	const { contentVisibility: setting } = await lockContentSetting(tx, { type: "USER", id: successorUserId });
	const speaker = whoIsSpeaking({ pageId: event.pageId, asPageId: event.asPageId });
	const tier = limitTier(event.contentVisibility, speaker, setting);
	await tx.event.update({
		where: { id: eventId },
		data: { userId: successorUserId, contentVisibility: tier },
	});
	await tx.post.updateMany({
		where: { eventId },
		data: { userId: successorUserId, contentVisibility: tier },
	});
}

export async function addEventHost(
	viewer: ViewerContext & { userId: string },
	eventId: string,
	userId: string,
): Promise<void> {
	await requireHostedEvent(viewer, eventId, "You can only add hosts to events you host");
	const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
	if (!user) throw new DomainError("Person not found", "not_found");
	const existing = await prisma.permission.findUnique({
		where: { userId_resourceId_resourceType: { userId, resourceId: eventId, resourceType: ResourceType.EVENT } },
	});
	if (existing) throw new DomainError("That person already hosts this event");
	await grantPermission(userId, eventId, ResourceType.EVENT, PermissionRole.ADMIN);
	await emitActivity(
		"event.host_added",
		{ type: "USER", id: viewer.userId },
		{ type: "USER", id: userId },
		{ type: NotificationObject.EVENT, id: eventId },
	);
	logAction("event.host_added", viewer.userId, { eventId, userId });
}

export async function removeEventHost(
	viewer: ViewerContext & { userId: string },
	eventId: string,
	userId: string,
): Promise<void> {
	const event = await requireHostedEvent(viewer, eventId, "You can only remove hosts from events you host");
	await prisma.$transaction(async (tx) => {
		await lockAdminChanges(eventId, ResourceType.EVENT, tx);
		if (!event.asPageId && await wouldRemoveLastAdmin(eventId, userId, tx, ResourceType.EVENT)) {
			throw new DomainError("You're the last host. Add another host or cancel the event first.");
		}
		await revokePermission(userId, eventId, ResourceType.EVENT, tx);
		if (!event.asPageId && event.userId === userId) {
			const successors = await getSuccessorAdminIds([eventId], userId, tx, ResourceType.EVENT);
			const successor = successors.get(eventId);
			if (!successor) throw new DomainError("You're the last host. Add another host or cancel the event first.");
			await passPersonalEventTo(eventId, successor, tx);
		}
	});
	logAction("event.host_removed", viewer.userId, { eventId, userId });
}

export async function listEventHosts(eventId: string): Promise<EventHostList | null> {
	const event = await prisma.event.findUnique({
		where: { id: eventId },
		select: {
			userId: true,
			asPageId: true,
			user: { select: publicUserEmbedFields },
			page: { select: publicPageEmbedFields },
		},
	});
	if (!event) return null;
	const perms = await getResourcePermissions(eventId, ResourceType.EVENT);
	const postedAs = event.asPageId && event.page
		? {
			type: "PAGE" as const,
			id: event.page.id,
			name: event.page.name,
			handle: event.page.handle,
			avatarImageId: event.page.avatarImageId,
			avatarImage: event.page.avatarImage,
		}
		: {
			type: "USER" as const,
			id: event.user.id,
			name: event.user.displayName || event.user.handle,
			handle: event.user.handle,
			avatarImageId: event.user.avatarImageId,
			avatarImage: event.user.avatarImage,
		};
	const extraUserId = event.asPageId ? null : event.userId;
	const hosts = perms
		.filter((p) => p.userId !== extraUserId)
		.map((p) => ({ userId: p.userId, user: p.user as CardUser, hasHostRow: true as const }));
	return { postedAs, hosts };
}

export async function listEventInvites(eventId: string): Promise<EventInviteItem[]> {
	const rows = await prisma.eventInvite.findMany({
		where: { eventId },
		orderBy: { createdAt: "asc" },
		select: {
			id: true,
			email: true,
			user: { select: publicUserEmbedFields },
		},
	});
	return rows.map((row) => ({
		id: row.id,
		email: row.email,
		user: row.user as CardUser | null,
	}));
}

export async function inviteToEvent(
	viewer: ViewerContext & { userId: string },
	eventId: string,
	input: { userId?: string; email?: string },
): Promise<void> {
	const event = await requireHostedEvent(viewer, eventId, "You can only invite people to events you host");

	let userId = typeof input.userId === "string" && input.userId ? input.userId : null;
	let email = input.email ? normalizeEmail(input.email) : "";
	if (!userId && email) {
		if (!validateEmail(email)) throw new DomainError("Enter a valid email");
		const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
		if (existing) {
			userId = existing.id;
			email = "";
		}
	} else if (userId) {
		const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true } });
		if (!user) throw new DomainError("Person not found", "not_found");
		email = "";
	} else {
		throw new DomainError("Pick a person or enter an email");
	}

	const duplicate = await prisma.eventInvite.findFirst({
		where: { eventId, OR: [...(userId ? [{ userId }] : []), ...(email ? [{ email }] : [])] },
	});
	if (duplicate) throw new DomainError("That person is already invited");

	if (email) {
		const used = await prisma.eventInvite.count({
			where: { invitedByUserId: viewer.userId, email: { not: null }, createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } },
		});
		if (used >= EMAIL_INVITE_DAILY_CAP) {
			throw new DomainError(`You can send up to ${EMAIL_INVITE_DAILY_CAP} email invites a day.`);
		}
	}

	await prisma.eventInvite.create({
		data: { eventId, userId, email: email || null, invitedByUserId: viewer.userId },
	});

	if (userId) {
		await emitActivity(
			"event.invited",
			{ type: "USER", id: viewer.userId },
			{ type: "USER", id: userId },
			{ type: NotificationObject.EVENT, id: eventId },
		);
	} else if (email) {
		const [inviter, details] = await Promise.all([
			prisma.user.findUnique({
				where: { id: viewer.userId },
				select: { displayName: true, firstName: true, lastName: true, handle: true },
			}),
			prisma.event.findUnique({ where: { id: eventId }, select: { title: true } }),
		]);
		const inviterName = inviter ? getUserDisplayName(inviter) : "Someone";
		const title = details?.title?.trim() || "the event";
		const url = absoluteUrl(EVENT_DETAIL(event.id));
		after(async () => {
			const sent = await sendEventInviteEmails([{ to: email, inviterName, eventTitle: title, url }]);
			if (!sent.ok) {
				logAction("event.invite_email_failed", viewer.userId, { eventId, email, error: sent.error });
			}
		});
	}
	logAction("event.invited", viewer.userId, { eventId, userId, email: email || null });
}

export async function removeEventInvite(
	viewer: ViewerContext & { userId: string },
	eventId: string,
	inviteId: string,
): Promise<void> {
	await requireHostedEvent(viewer, eventId, "You can only change invites on events you host");
	const deleted = await prisma.eventInvite.deleteMany({ where: { id: inviteId, eventId } });
	if (deleted.count === 0) throw new DomainError("Invite not found", "not_found");
	logAction("event.invite_removed", viewer.userId, { eventId, inviteId });
}
