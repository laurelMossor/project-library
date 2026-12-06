// ⚠️ SERVER-ONLY: This file uses prisma (database client)
// Do not import this in client components! Only use in API routes, server components, or "use server" functions.

import { AttachmentTarget, NotificationObject } from "@prisma/client";
import { assertStatusTransition } from "./content-status";
import { notifyPageActivity } from "./content-activity";
import { prisma } from "./prisma";
import { EventItem, type EventCreateData } from "../../types/event";
import { DomainError } from "./domain-error";
import { canModerateContent } from "./permission";
import { resolveContentPlacement } from "./content-placement";
import { removeStoragePaths } from "./storage";
import { isValidCoordinate, validateEventData } from "@/lib/validations";
import { logAction } from "./log";
import { eventWithUserFields, eventCollectionFields, EventFromQuery, toCollectionMeta } from "./fields";
import { getImagesForTarget, getImagesForTargetsBatch, detachAllForTargets } from "./image-attachment";
import { COLLECTION_TYPES } from "@/lib/types/collection";
import type { ImageItem } from "@/lib/types/image";
import type { ViewerContext } from "./visibility";
import { collectionOf, lockContentSetting, requireViewableEvent, whereVisibleTo } from "./visibility";
import { decideContentChange, parseContentChange, profilePostedOn, saveContentChange, type ContentItem, type EventText } from "./content-changes";
import type { EntityRef } from "./activity";
import { withCanPin } from "./pin";

/** Transform Prisma query result to EventItem */
function toEventItem(event: EventFromQuery, images: ImageItem[]): EventItem {
	return {
		...event,
		type: COLLECTION_TYPES.EVENT,
		images,
	};
}

/** One event, already gated, with its images. Null when it's missing or this viewer can't open it. */
export async function getEventVisibleTo(id: string, viewer: ViewerContext): Promise<EventItem | null> {
	const event = await prisma.event.findFirst({
		where: whereVisibleTo(viewer, { id }),
		select: eventWithUserFields,
	});
	if (!event) return null;
	const images = await getImagesForTarget("EVENT", id);
	return toEventItem(event, images);
}

/** A profile's events: what belongs there, and what this viewer may see. */
export async function getEvents(profile: EntityRef, viewer: ViewerContext): Promise<EventItem[]> {
	const events = await prisma.event.findMany({
		where: collectionOf(profile, viewer, {}),
		select: eventCollectionFields,
		orderBy: { createdAt: "desc" },
	});
	const eventIds = events.map(e => e.id);
	const imagesMap = await getImagesForTargetsBatch("EVENT", eventIds);
	const scope = profile.type === "PAGE" ? { pageId: profile.id } : { userId: profile.id };
	return withCanPin(events.map(({ _count, updates, ...e }) => ({
		...toEventItem(e, imagesMap.get(e.id) || []),
		...toCollectionMeta({ _count, updates }),
	})), viewer.userId, scope, viewer);
}

function parseNumber(value: unknown): number | null {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string") {
		const parsed = Number(value);
		return Number.isFinite(parsed) ? parsed : null;
	}
	return null;
}

/**
 * Create an event — the single write path for event creation. A draft is lenient (blank
 * fields, default date a week out, but a pin must be a valid pair); otherwise the full
 * create validation applies and it's born PUBLISHED. Returns the new event's id.
 */
export async function createEvent(userId: string, data: EventCreateData): Promise<string> {
	const { title, content, eventDateTime, eventTimezone, location, latitude, longitude, tags, topics, isDraft, pageId, asPageId, showOnAuthorProfile } = data;

	const placement = await resolveContentPlacement(userId, { asPageId, pageId, showOnAuthorProfile });
	const cleanTags = tags?.map((tag) => String(tag).trim()).filter(Boolean) ?? [];
	const parsedLatitude = parseNumber(latitude);
	const parsedLongitude = parseNumber(longitude);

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
		const validation = validateEventData({
			title: title ?? "",
			content: content ?? "",
			eventDateTime: parsedDateTime,
			location: location ?? "",
			latitude: parsedLatitude ?? undefined,
			longitude: parsedLongitude ?? undefined,
			tags: cleanTags,
		});
		if (!validation.valid) throw new DomainError(validation.error ?? "Invalid event data");
		fields = { title: (title ?? "").trim(), content: (content ?? "").trim(), eventDateTime: parsedDateTime, location: (location ?? "").trim() };
	}

	// It may be born published, so it takes the setting under the same lock a setting change holds.
	const event = await prisma.$transaction(async (tx) => {
		const { contentVisibility } = await lockContentSetting(tx, profilePostedOn({ userId, pageId: placement.pageId }));
		return tx.event.create({
			data: {
				userId,
				pageId: placement.pageId,
				asPageId: placement.asPageId,
				showOnAuthorProfile: placement.showOnAuthorProfile,
				...fields,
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
	});
	logAction("event.created", userId, { eventId: event.id, status: isDraft ? "DRAFT" : "PUBLISHED" });
	if (assertStatusTransition(null, isDraft ? "DRAFT" : "PUBLISHED").publishes) {
		await notifyPageActivity(NotificationObject.EVENT, { id: event.id, userId, ...placement, isUpdateOrReply: false }, userId);
	}
	return event.id;
}

const editableEventSelect = {
	id: true, userId: true, pageId: true, asPageId: true, showOnAuthorProfile: true,
	status: true, contentVisibility: true, pinnedAt: true,
	title: true, content: true, tags: true, topics: true,
	eventDateTime: true, eventTimezone: true, location: true, latitude: true, longitude: true,
} as const;

/** The event a save may change, or null when this viewer can't open it. */
export async function getEditableEvent(id: string, viewer: ViewerContext): Promise<ContentItem<EventText> | null> {
	const row = await prisma.event.findFirst({ where: whereVisibleTo(viewer, { id }), select: editableEventSelect });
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
		text: {
			title: row.title, content: row.content, tags: row.tags, topics: row.topics,
			eventDateTime: row.eventDateTime, eventTimezone: row.eventTimezone,
			location: row.location, latitude: row.latitude, longitude: row.longitude,
		},
	};
}

/** Update an event as the viewer. Not viewable → not found. The shared save writes only what changed. */
export async function updateEvent(viewer: ViewerContext & { userId: string }, id: string, input: unknown): Promise<void> {
	const current = await getEditableEvent(id, viewer);
	if (!current) throw new DomainError("Event not found", "not_found");
	const { change, text } = parseContentChange<EventText>("event", input);
	const next = await decideContentChange(viewer.userId, current, change, text);
	await saveContentChange(current, next, viewer.userId);
}

/** Delete an event as the viewer: not viewable → not_found, then moderation rights; then its photo blobs. */
export async function removeEvent(viewer: ViewerContext & { userId: string }, id: string): Promise<void> {
	const existing = await requireViewableEvent(id, viewer);
	if (!existing) throw new DomainError("Event not found", "not_found");
	if (!(await canModerateContent(viewer.userId, existing))) {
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
		// A new update's eventId foreign key share-locks this row, so it waits.
		await tx.$queryRaw`SELECT id FROM "events" WHERE id = ${id} FOR UPDATE`;
		const posts = await tx.post.findMany({ where: { eventId: id }, select: { id: true } });
		const paths = await detachAllForTargets(
			[
				{ type: AttachmentTarget.EVENT, targetId: id },
				...posts.map((post) => ({ type: AttachmentTarget.POST, targetId: post.id })),
			],
			tx,
		);
		await tx.event.delete({ where: { id } });
		return paths;
	}, { timeout: 30_000, maxWait: 10_000 });
}
