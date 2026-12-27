import type { RsvpStatus } from "@prisma/client";
import { BaseCollectionItem } from "./collection-item";
import { ImageItem } from "./image";
import type { PostItem } from "./post";
import type { CardUser } from "./card";

/**
 * Event type - matches Prisma schema v0.4
 * Extends BaseCollectionItem with event-specific fields
 * Note: 'type' field is derived (not in database) for TypeScript type discrimination
 */
export type EventStatus = "DRAFT" | "PUBLISHED";

export interface EventItem extends BaseCollectionItem {
	type: "event"; // Derived field for type discrimination
	eventDateTime: Date;
	eventEndDateTime: Date | null;
	eventTimezone: string | null;
	location: string;
	latitude: number | null;
	longitude: number | null;
	status: EventStatus;
	cancelledAt?: Date | null;
	capacity?: number | null;
	/** The viewer's own answer. Only `getMyEvents` sets it, on the Going list. */
	viewerRsvp?: RsvpStatus;
	images: ImageItem[]; // Images associated with this event (via ImageAttachment)
	updates?: PostItem[]; // Child posts (optional, loaded when needed)
}

export interface EventCreateInput {
	title: string;
	content: string;
	eventDateTime: Date;
	eventEndDateTime?: Date | null;
	eventTimezone?: string;
	location: string;
	latitude?: number | null;
	longitude?: number | null;
	tags?: string[];
}

export interface EventUpdateInput {
	title?: string | null;
	content?: string;
	eventDateTime?: Date;
	eventEndDateTime?: Date | null;
	eventTimezone?: string | null;
	location?: string;
	latitude?: number | null;
	longitude?: number | null;
	capacity?: number | null;
	tags?: string[];
	status?: EventStatus;
	// visibility is derived from the owning profile — never client-set.
}

/** Everything an event edit may change — the input to the update Server Action. */
export type EventUpdateData = {
	title?: string;
	content?: string;
	/** ISO string (or Date) for the start. */
	eventDateTime?: string | Date;
	eventEndDateTime?: string | Date | null;
	eventTimezone?: string | null;
	location?: string;
	latitude?: number | string | null;
	longitude?: number | string | null;
	tags?: string[];
	topics?: string[];
	status?: EventStatus;
	/** The server sets the time. True pins; false unpins. */
	pinned?: boolean;
	/** A draft's visibility, as the form shows it. */
	contentVisibility?: import("@prisma/client").ContentVisibility;
	pageId?: string | null;
	asPageId?: string | null;
	showOnAuthorProfile?: boolean;
	capacity?: number | null;
};

/** Input to the create Server Action. */
export type EventCreateData = Omit<EventUpdateData, "status" | "pinned" | "contentVisibility"> & {
	/** A draft (the inline-edit entry point) is lenient: blank fields and a default date a week out. */
	isDraft?: boolean;
};

/** Posted-as identity plus the event's HOST rows. */
export type EventHostList = {
	postedAs: {
		type: "USER" | "PAGE";
		id: string;
		name: string;
		handle: string;
		avatarImageId: string | null;
		avatarImage: { url: string } | null;
	};
	hosts: { userId: string; user: CardUser; hasHostRow: true }[];
};

export type EventInviteItem = {
	id: string;
	email: string | null;
	user: CardUser | null;
};

/** A profile's own events on /events, by tab (`getMyEvents`). */
export type MyEvents = { hosting: EventItem[]; invited: EventItem[]; going: EventItem[] };
