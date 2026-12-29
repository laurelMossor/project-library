// One save for a post or an event: parse → the next row → the rules for what changed → write what changed.

import { isDeepStrictEqual } from "node:util";
import { AttachmentTarget, ContentVisibility, PermissionRole, ResourceType, type Prisma } from "@prisma/client";
import { carryVisibilityOver, isVisibilityAllowed, whoIsSpeaking, CONTENT_VISIBILITY, type Speaker } from "@/lib/const/content-visibility";
import { descendantPostsWhere } from "./content-tree";
import { profilePostedOn, resolveContentPlacement, type ContentPlacement } from "./content-placement";
import { assertStatusTransition } from "./content-status";
import { notifyPageActivity } from "./content-activity";
import { DomainError } from "./domain-error";
import { canEditContent, canPlaceContent, contentAuthority, eventAuthority, grantPermission, revokePermission } from "./permission";
import { assertPinChange } from "./pin";
import { prisma } from "./prisma";
import { lockContentSetting, profileSettings } from "./visibility";
import { postHasContent } from "@/lib/utils/content";
import { parseNumber, validateContentChange, validateEventPublishable, validateEventTimes, validateEventUpdateData, validatePostUpdateData } from "@/lib/validations";
import { cleanTags } from "@/lib/utils/text";
import type { ContentChange, PostText } from "@/lib/types/content-change";

/** An event's text as a save holds it: dates parsed. `EventUpdateData` is what the client sends (string dates). */
export type EventText = PostText & {
	eventDateTime?: Date;
	eventEndDateTime?: Date | null;
	eventTimezone?: string | null;
	location?: string;
	latitude?: number | null;
	longitude?: number | null;
	capacity?: number | null;
};

export type ContentItem<Text> = ContentPlacement & {
	id: string;
	kind: "post" | "event";
	userId: string;
	isUpdateOrReply: boolean;
	status: "DRAFT" | "PUBLISHED";
	/** The status of what an update or reply belongs to. Null for a top-level post or event. */
	parentStatus: "DRAFT" | "PUBLISHED" | null;
	contentVisibility: ContentVisibility;
	pinnedAt: Date | null;
	/** Set when the event has been cancelled. Posts omit this. */
	cancelledAt?: Date | null;
	text: Text;
};

const POST_TEXT = ["title", "content", "tags", "topics"] as const;
const EVENT_TEXT = [...POST_TEXT, "eventDateTime", "eventEndDateTime", "eventTimezone", "location", "latitude", "longitude", "capacity"] as const;
const TEXT_KEYS = { post: POST_TEXT, event: EVENT_TEXT } satisfies Record<ContentItem<unknown>["kind"], readonly string[]>;

function defined<T extends object>(value: T): Partial<T> {
	return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as Partial<T>;
}

function normalizePostText(text: PostText): PostText {
	const validation = validatePostUpdateData(text);
	if (!validation.valid) throw new DomainError(validation.error ?? "Invalid update");
	return defined({
		title: text.title === undefined ? undefined : text.title?.trim() || null,
		content: text.content === undefined ? undefined : text.content.trim(),
		tags: text.tags === undefined ? undefined : cleanTags(text.tags),
		topics: text.topics === undefined ? undefined : text.topics,
	});
}

function normalizeEventText(text: EventText): EventText {
	const eventDateTime = text.eventDateTime === undefined
		? undefined
		: text.eventDateTime instanceof Date ? text.eventDateTime : new Date(text.eventDateTime);
	// A save sends null to clear the end, so a blank string is refused as an invalid date.
	// Create reads a blank end as none (event.ts `parseEndDate`): its form sends "" for an empty field.
	const eventEndDateTime = text.eventEndDateTime === undefined
		? undefined
		: text.eventEndDateTime === null ? null
		: text.eventEndDateTime instanceof Date ? text.eventEndDateTime : new Date(text.eventEndDateTime);
	const latitude = text.latitude === undefined ? undefined : parseNumber(text.latitude);
	const longitude = text.longitude === undefined ? undefined : parseNumber(text.longitude);
	const capacity = text.capacity === undefined
		? undefined
		: text.capacity === null ? null
		: parseNumber(text.capacity);
	const validation = validateEventUpdateData({
		title: text.title,
		content: text.content,
		eventDateTime,
		eventEndDateTime,
		eventTimezone: text.eventTimezone,
		location: text.location,
		latitude,
		longitude,
		capacity,
		tags: text.tags,
	});
	if (!validation.valid) throw new DomainError(validation.error ?? "Invalid update");
	return defined({
		...normalizePostText(text),
		eventDateTime,
		eventEndDateTime,
		eventTimezone: text.eventTimezone,
		location: text.location === undefined ? undefined : text.location.trim(),
		latitude,
		longitude,
		capacity,
	});
}

/** Types checked by `validateContentChange`, unknown keys dropped, then text trimmed the way it is today. */
export function parseContentChange<Text>(kind: ContentItem<unknown>["kind"], input: unknown): { change: ContentChange; text: Partial<Text> } {
	const data = input ?? {};
	const validation = validateContentChange(kind, data);
	if (!validation.valid) throw new DomainError(validation.error ?? "Invalid update");
	const sent = data as ContentChange & Record<string, unknown>;
	const change: ContentChange = {
		pageId: sent.pageId,
		asPageId: sent.asPageId,
		showOnAuthorProfile: sent.showOnAuthorProfile,
		status: sent.status,
		pinned: sent.pinned,
		contentVisibility: sent.contentVisibility,
	};
	const text = pick(sent, TEXT_KEYS[kind]);
	const normalized = kind === "post" ? normalizePostText(text as PostText) : normalizeEventText(text as EventText);
	return { change, text: normalized as Partial<Text> };
}

type ContentSettings = { before: ContentVisibility; after: ContentVisibility };
type StepInput<Text> = {
	change: ContentChange;
	text: Partial<Text>;
	placement: ContentPlacement;
	settings: ContentSettings;
	publishes: boolean;
	now: Date;
};

function placementDiffers(placement: ContentPlacement, item: ContentPlacement): boolean {
	return placement.pageId !== item.pageId
		|| placement.asPageId !== item.asPageId
		|| placement.showOnAuthorProfile !== item.showOnAuthorProfile;
}

function pinnedAtAfter(current: Date | null, pinned: boolean, now: Date): Date | null {
	if (!pinned) return null;
	return current ?? now;
}

/** A sent visibility is kept exactly, or refused. Never lowered. */
function visibilityAsSent(visibility: ContentVisibility, speaker: Speaker, contentSetting: ContentVisibility): ContentVisibility {
	if (isVisibilityAllowed(visibility, speaker, contentSetting)) return visibility;
	throw new DomainError(`Member posts on this page can't be ${CONTENT_VISIBILITY[visibility].label} while it's set to ${CONTENT_VISIBILITY[contentSetting].label}.`);
}

type Step = <Text extends object>(item: ContentItem<Text>, input: StepInput<Text>) => ContentItem<Text>;

/** Text, then a move carries the visibility, then a sent visibility replaces it, then publish, then pin. */
const NEXT_ROW_STEPS: Step[] = [
	(item, { text }) => ({ ...item, text: { ...item.text, ...text } }),
	(item, { placement, settings }) => (placementDiffers(placement, item)
		? {
			...item,
			...placement,
			contentVisibility: carryVisibilityOver({
				visibility: item.contentVisibility,
				speaker: whoIsSpeaking(placement),
				from: settings.before,
				to: settings.after,
			}),
		}
		: item),
	(item, { change, settings }) => (change.contentVisibility === undefined
		? item
		: { ...item, contentVisibility: visibilityAsSent(change.contentVisibility, whoIsSpeaking(item), settings.after) }),
	(item, { publishes }) => (publishes ? { ...item, status: "PUBLISHED" } : item),
	(item, { change, now }) => (change.pinned === undefined ? item : { ...item, pinnedAt: pinnedAtAfter(item.pinnedAt, change.pinned, now) }),
];

function nextRow<Text extends object>(current: ContentItem<Text>, input: StepInput<Text>): ContentItem<Text> {
	return NEXT_ROW_STEPS.reduce((item, step) => step(item, input), current);
}

type ColumnGroup = "text" | "placement" | "visibility" | "status" | "pin";
type Permission = "editIt" | "pinIt" | "placeIt";

/** Who may change which columns, and when. `visibility` is `isTopLevelDraft` (content-visibility.ts) as a save rule. */
const COLUMN_RULES: Record<ColumnGroup, { needs: Permission; allowedWhile: readonly ("DRAFT" | "PUBLISHED")[]; onUpdatesAndReplies: boolean; label: string }> = {
	text:      { needs: "editIt",  allowedWhile: ["DRAFT", "PUBLISHED"], onUpdatesAndReplies: true,  label: "The text" },
	placement: { needs: "placeIt", allowedWhile: ["DRAFT"],              onUpdatesAndReplies: false, label: "Post to and Posting as" },
	visibility: { needs: "editIt", allowedWhile: ["DRAFT"],             onUpdatesAndReplies: false, label: "Visibility" },
	status:    { needs: "editIt", allowedWhile: ["DRAFT"],              onUpdatesAndReplies: true,  label: "Publishing" },
	pin:       { needs: "pinIt",  allowedWhile: ["DRAFT", "PUBLISHED"], onUpdatesAndReplies: true,  label: "Pinning" },
};

const COLUMN_GROUP: Record<string, ColumnGroup> = {
	title: "text", content: "text", tags: "text", topics: "text",
	eventDateTime: "text", eventEndDateTime: "text", eventTimezone: "text", location: "text", latitude: "text", longitude: "text", capacity: "text",
	pageId: "placement", asPageId: "placement", showOnAuthorProfile: "placement",
	contentVisibility: "visibility",
	status: "status",
	pinnedAt: "pin",
};

async function checkedPlacement(userId: string, current: ContentItem<unknown>, change: ContentChange): Promise<ContentPlacement> {
	const placement: ContentPlacement = {
		pageId: change.pageId === undefined ? current.pageId : change.pageId,
		asPageId: change.asPageId === undefined ? current.asPageId : change.asPageId,
		showOnAuthorProfile: change.showOnAuthorProfile === undefined ? current.showOnAuthorProfile : change.showOnAuthorProfile,
	};
	const moving = placementDiffers(placement, current);
	const publishing = change.status === "PUBLISHED" && current.status === "DRAFT";
	if (!moving && !publishing) return placement;
	if (current.isUpdateOrReply) {
		// It can't move (assertAllowedNow refuses that). Publishing it still checks this person
		// may post where it lives, the same check as a top-level publish (R8).
		if (publishing) await resolveContentPlacement(userId, { parent: current });
		return placement;
	}
	return resolveContentPlacement(userId, placement);
}

function changedColumns<Text extends object>(current: ContentItem<Text>, next: ContentItem<Text>): Record<string, unknown> {
	const columns: Record<string, unknown> = {};
	for (const key of ["pageId", "asPageId", "showOnAuthorProfile", "contentVisibility", "status", "pinnedAt"] as const) {
		if (!isDeepStrictEqual(current[key], next[key])) columns[key] = next[key];
	}
	const names = current.kind === "post" ? POST_TEXT : EVENT_TEXT;
	for (const key of names) {
		const before = (current.text as Record<string, unknown>)[key];
		const after = (next.text as Record<string, unknown>)[key];
		if (!isDeepStrictEqual(before, after)) columns[key] = after;
	}
	return columns;
}

function changedGroups<Text extends object>(current: ContentItem<Text>, next: ContentItem<Text>): ColumnGroup[] {
	const groups = new Set<ColumnGroup>();
	for (const key of Object.keys(changedColumns(current, next))) {
		const group = COLUMN_GROUP[key];
		if (group) groups.add(group);
	}
	return [...groups];
}

function assertAllowedNow(group: ColumnGroup, current: ContentItem<unknown>) {
	const rule = COLUMN_RULES[group];
	if (current.isUpdateOrReply && !rule.onUpdatesAndReplies) {
		throw new DomainError(`${rule.label} follows what it updates.`);
	}
	if (!rule.allowedWhile.includes(current.status)) {
		throw new DomainError(`${rule.label} can't change after it's published.`);
	}
}

// An event counts its hosts. A post, an update included, is edited and placed by its author or the
// page it speaks as (§5.5), so its eventId is left off.
function authorityFor(item: ContentItem<unknown>) {
	const row = { userId: item.userId, asPageId: item.asPageId, pageId: item.pageId };
	return item.kind === "event" ? eventAuthority({ ...row, id: item.id }) : contentAuthority({ ...row, eventId: null });
}

const PERMISSION_CHECKS: Record<Permission, (attempt: { userId: string; current: ContentItem<unknown>; next: ContentItem<unknown> }) => Promise<void>> = {
	editIt: async ({ userId, current, next }) => {
		const allowed = await Promise.all([
			canEditContent(userId, authorityFor(current)),
			canEditContent(userId, authorityFor(next)),
		]);
		if (allowed.includes(false)) throw new DomainError(`You can only edit your own ${current.kind}s`, "forbidden");
	},
	placeIt: async ({ userId, current, next }) => {
		const allowed = await Promise.all([
			canPlaceContent(userId, authorityFor(current)),
			canPlaceContent(userId, authorityFor(next)),
		]);
		if (allowed.includes(false)) throw new DomainError("Only the person who started this draft can change Posting as.", "forbidden");
	},
	pinIt: ({ userId, next }) => assertPinChange(userId, { kind: next.kind, id: next.id, userId: next.userId, pageId: next.pageId }, next.pinnedAt?.toISOString() ?? null),
};

export async function decideContentChange<Text extends object>(
	userId: string,
	current: ContentItem<Text>,
	change: ContentChange,
	text: Partial<Text>,
): Promise<ContentItem<Text>> {
	const placement = await checkedPlacement(userId, current, change);
	const settings = {
		before: (await profileSettings(profilePostedOn(current))).contentVisibility,
		after: (await profileSettings(profilePostedOn({ ...current, ...placement }))).contentVisibility,
	};
	const { publishes } = assertStatusTransition(current.status, change.status, current.parentStatus);
	const next = nextRow(current, { change, text, placement, settings, publishes, now: new Date() });
	if (current.kind === "event") {
		const merged = next.text as EventText;
		if (merged.eventDateTime) {
			const times = validateEventTimes(merged.eventDateTime, merged.eventEndDateTime ?? null);
			if (!times.valid) throw new DomainError(times.error ?? "Invalid event times");
		}
	}
	const changed = changedGroups(current, next);
	changed.forEach((group) => assertAllowedNow(group, current));
	const permissionsNeeded = new Set(changed.map((group) => COLUMN_RULES[group].needs));
	for (const permission of permissionsNeeded) await PERMISSION_CHECKS[permission]({ userId, current, next });
	return next;
}

const PLACEMENT_AND_VISIBILITY_COLUMNS = ["pageId", "asPageId", "showOnAuthorProfile", "contentVisibility"] as const;

function pick(columns: Record<string, unknown>, names: readonly string[]): Record<string, unknown> {
	const picked: Record<string, unknown> = {};
	for (const name of names) {
		if (name in columns) picked[name] = columns[name];
	}
	return picked;
}

/**
 * Carry a placement or visibility change down to the updates. A post's replies copy all of it. An
 * event's updates copy only where it lives and its visibility: they speak as their own author, never
 * as the event's page, and never show on a profile (§5.5).
 */
async function copyToUpdates(tx: Prisma.TransactionClient, next: ContentItem<unknown>, columns: Record<string, unknown>) {
	const data = next.kind === "post" ? columns : pick(columns, EVENT_UPDATE_COLUMNS);
	if (Object.keys(data).length === 0) return;
	const parent = next.kind === "post"
		? { type: "POST" as const, where: { id: next.id } }
		: { type: "EVENT" as const, where: { id: next.id } };
	for (const where of descendantPostsWhere(parent)) await tx.post.updateMany({ where, data });
}

const EVENT_UPDATE_COLUMNS = ["pageId", "contentVisibility"] as const;

async function assertPublishable(next: ContentItem<object>) {
	if (next.kind === "post") {
		const text = next.text as PostText;
		if (!postHasContent({ title: text.title, content: text.content })) {
			const imageCount = await prisma.imageAttachment.count({ where: { type: AttachmentTarget.POST, targetId: next.id } });
			if (imageCount === 0) throw new DomainError("Cannot publish an empty post");
		}
		return;
	}
	const check = validateEventPublishable(next.text as EventText);
	if (!check.valid) throw new DomainError(check.error ?? "Cannot publish an incomplete event");
}

const UPDATE_ROW = {
	post: (tx: Prisma.TransactionClient, where: Prisma.PostWhereInput, data: Record<string, unknown>) =>
		tx.post.updateMany({ where, data }),
	event: (tx: Prisma.TransactionClient, where: Prisma.EventWhereInput, data: Record<string, unknown>) =>
		tx.event.updateMany({ where, data }),
};

/** Keep a personal event's creator host row in step with placement. */
async function syncEventCreatorHost(
	tx: Prisma.TransactionClient,
	current: ContentItem<unknown>,
	next: ContentItem<unknown>,
) {
	const wasPersonal = !current.asPageId;
	const isPersonal = !next.asPageId;
	if (wasPersonal && !isPersonal) {
		await revokePermission(current.userId, next.id, ResourceType.EVENT, tx);
	} else if (!wasPersonal && isPersonal) {
		await grantPermission(next.userId, next.id, ResourceType.EVENT, PermissionRole.HOST, tx);
	} else if (isPersonal && current.userId !== next.userId) {
		await revokePermission(current.userId, next.id, ResourceType.EVENT, tx);
		await grantPermission(next.userId, next.id, ResourceType.EVENT, PermissionRole.HOST, tx);
	}
}

/**
 * Write what changed. `published` is true only when this call is the one that published it
 * (two racing publishes write once), so the caller's after-publish work runs once.
 */
export async function saveContentChange<Text extends object>(
	current: ContentItem<Text>,
	next: ContentItem<Text>,
	actorUserId: string,
): Promise<{ published: boolean }> {
	const columns = changedColumns(current, next);
	if (Object.keys(columns).length === 0) return { published: false };
	const publishing = columns.status === "PUBLISHED";
	if (publishing) await assertPublishable(next);
	const where = publishing ? { id: next.id, status: "DRAFT" as const } : { id: next.id };
	const placementAndVisibility = pick(columns, PLACEMENT_AND_VISIBILITY_COLUMNS);
	// The visibility was checked against a setting read before this write. Check it again under the
	// lock a setting change holds, so a change that landed in between refuses the save (R3, R9).
	const recheckVisibility = !next.isUpdateOrReply && (publishing || Object.keys(placementAndVisibility).length > 0);
	const written = await prisma.$transaction(async (tx) => {
		if (recheckVisibility) {
			const { contentVisibility: setting } = await lockContentSetting(tx, profilePostedOn(next));
			visibilityAsSent(next.contentVisibility, whoIsSpeaking(next), setting);
		}
		const { count } = await UPDATE_ROW[next.kind](tx, where, columns);
		if (count === 1) {
			await copyToUpdates(tx, next, placementAndVisibility);
			if (next.kind === "event") await syncEventCreatorHost(tx, current, next);
		}
		return count === 1;
	});
	if (publishing && written) {
		await notifyPageActivity(next.kind === "post" ? "POST" : "EVENT", {
			id: next.id,
			userId: next.userId,
			pageId: next.pageId,
			asPageId: next.asPageId,
			isUpdateOrReply: next.isUpdateOrReply,
		}, actorUserId);
	}
	return { published: publishing && written };
}
