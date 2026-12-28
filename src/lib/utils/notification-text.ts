// Single source of truth for notification wording. Both the in-app bell (notification-copy.ts) and the
// email channel (the flush → NotificationEmail) build their text here, so the two never drift. Pure and
// import-safe on client and server — takes primitive fields, resolves no identities.

import type { NotificationType, NotificationObject } from "@prisma/client";

export interface NotificationTextInput {
	type: NotificationType | string;
	/** Already-resolved actor display name (or a guest label / "Someone"). */
	actorName: string;
	objectType?: NotificationObject | null;
	objectTitle?: string | null;
	/** The page the post/event lives in, when the copy should name it. */
	objectPageName?: string | null;
	/** Set when the recipient is a page (the bell is scoped to it): names who was addressed instead of "you". */
	recipientPageName?: string | null;
}

/** `"post"` / `"event"`; defaults to post. */
function objectNoun(objectType?: NotificationObject | null): string {
	return objectType === "EVENT" ? "event" : "post";
}

/** A quoted title suffix, or empty. */
function titled(title?: string | null): string {
	return title ? ` “${title}”` : "";
}

/** "Admin" → "an", "Member" → "a". */
export function articleFor(word: string): "a" | "an" {
	return /^[aeiou]/i.test(word) ? "an" : "a";
}

/** Event news, with the event's title. The bell and the event email both say it this way. */
export type EventNewsKind = "spot_opened" | "changed" | "cancelled" | "reminder";

export function eventNewsText(kind: EventNewsKind, title: string): string {
	switch (kind) {
		case "spot_opened":
			return `A spot opened — you're going to ${title}`;
		case "changed":
			return `${title} changed its time or place`;
		case "cancelled":
			return `${title} was cancelled`;
		case "reminder":
			return `Reminder: ${title} is coming up`;
	}
}

/**
 * Plain-language text for one notification, from the recipient's point of view ("you / your"). Correct
 * for the identity-scoped bell and for a profile-scoped email section, since both address the recipient
 * identity directly.
 */
export function notificationText(n: NotificationTextInput): string {
	const who = n.actorName;
	switch (n.type) {
		case "COMMENT":
			return `${who} commented on your ${objectNoun(n.objectType)}${titled(n.objectTitle)}`;
		case "FOLLOW_REQUEST":
			return `${who} asked to follow you`;
		case "JOIN_REQUEST":
			return `${who} asked to join your page`;
		case "NEW_FOLLOWER":
			return `${who} started following you`;
		case "NEW_MEMBER":
			return `${who} joined your page`;
		case "RSVP":
			return n.objectTitle ? `${who} is going to your event ${n.objectTitle}` : `${who} is going to your event`;
		case "EVENT_UPDATE":
			return n.objectTitle ? `${who} posted an update to ${n.objectTitle}` : `${who} posted an event update`;
		case "EVENT_CHANGED":
			return n.objectTitle ? eventNewsText("changed", n.objectTitle) : "The event changed its time or place";
		case "EVENT_CANCELLED":
			return n.objectTitle ? eventNewsText("cancelled", n.objectTitle) : "The event was cancelled";
		case "SPOT_OPENED":
			return n.objectTitle ? eventNewsText("spot_opened", n.objectTitle) : "A spot opened — you're going";
		case "EVENT_REMINDER":
			return n.objectTitle ? eventNewsText("reminder", n.objectTitle) : "Reminder: an event you're going to is coming up";
		case "EVENT_HOST_ADDED":
			return n.objectTitle ? `${who} added you as a host of ${n.objectTitle}` : `${who} added you as a host of an event`;
		case "EVENT_INVITED":
			return n.objectTitle ? `${who} invited you to ${n.objectTitle}` : `${who} invited you to an event`;
		case "REQUEST_APPROVED":
			return `${who} accepted your request`;
		case "MEMBER_INVITE": {
			const role = n.objectTitle?.trim();
			if (!role) return `${who} invited you to join their page`;
			return `${who} invited you to be ${articleFor(role)} ${role} on their page`;
		}
		case "ROLE_CHANGED":
			return `${who} changed your role`;
		case "MENTION":
			return `${who} tagged ${n.recipientPageName ?? "you"} in ${articleFor(objectNoun(n.objectType))} ${objectNoun(n.objectType)}`;
		case "PAGE_ACTIVITY": {
			// Posts may have no title. objectPageName is null when the page itself is speaking.
			const page = n.objectPageName;
			const title = n.objectTitle ? ` “${n.objectTitle}”` : "";
			if (n.objectType === "EVENT") {
				if (page) return n.objectTitle ? `${who} added${title} to ${page}’s events` : `${who} added an event to ${page}`;
				return n.objectTitle ? `${who} added the event${title}` : `${who} added an event`;
			}
			return page ? `${who} posted${title} in ${page}` : `${who} posted${title} to the page`;
		}
		default:
			return `${who} sent you a notification`;
	}
}

/** A second line under a bell row, when that notification asks the recipient to act. */
export function notificationPrompt(type: NotificationType | string): string | null {
	if (type === "MEMBER_INVITE") return "Approve or Decline?";
	return null;
}
