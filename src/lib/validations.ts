import { ProfileData } from "./types/user";
import type { PermissionRole, ProfileVisibility, ContentVisibility, MembershipPolicy } from "@prisma/client";
import type { EventCreateInput, EventUpdateInput } from "./types/event";
import type { PostCreateInput, PostUpdateInput } from "./types/post";
import type { RsvpCreateInput } from "./types/rsvp";
import { ALL_ROLES } from "./const/roles";
import { isContentVisibility, PROFILE_SETTING_VISIBILITIES } from "./const/content-visibility";
import { ANSWER_STATUSES } from "./const/rsvp";
import { isReservedHandle } from "./const/reserved-handles";
import { MAX_GROUP_NAME_LENGTH, MAX_GROUP_PARTICIPANTS, type MessagingIdentityRef } from "./const/messaging";

// Validation utilities for user input
// Provides reusable validation functions for email, handle, password, and profile data

/** The longest topic a post or event may carry. A topic filter in the URL is cut to this too. */
export const MAX_TAG_LENGTH = 50;

export function validateEmail(email: string): boolean {
	if (!email || typeof email !== "string") return false;
	return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

/**
 * Canonicalize an email for storage/lookup: lowercase + trim. Non-strings
 * collapse to "" (which then fails validateEmail). Single source of truth so
 * signup, login, and the password/verification flows normalize identically.
 */
export function normalizeEmail(input: unknown): string {
	return typeof input === "string" ? input.toLowerCase().trim() : "";
}

/**
 * Parse a comma/whitespace/semicolon-separated list of addresses (the email-invite field).
 * Normalized and de-duplicated, in input order; anything that fails validateEmail lands in `invalid`.
 */
export function parseEmailList(input: string): { valid: string[]; invalid: string[] } {
	const valid: string[] = [];
	const invalid: string[] = [];
	for (const part of input.split(/[\s,;]+/)) {
		const email = normalizeEmail(part);
		if (!email) continue;
		const bucket = validateEmail(email) ? valid : invalid;
		if (!bucket.includes(email)) bucket.push(email);
	}
	return { valid, invalid };
}

const PERMISSION_ROLES = new Set<string>(ALL_ROLES);

/**
 * A client-supplied role, or null when it isn't one of `ALL_ROLES`.
 * Which roles a page may offer is `assignableRoles`, not this check.
 */
export function parsePermissionRole(role: unknown): PermissionRole | null {
	if (typeof role !== "string" || !PERMISSION_ROLES.has(role)) return null;
	return role as PermissionRole;
}

/** Prisma `@default(cuid())` shape: `c` plus 24 lowercase base-36 characters. */
export function isCuid(value: string): boolean {
	return /^c[0-9a-z]{24}$/.test(value);
}

/**
 * The characters a handle may contain, as a regex character-class body. The single owner of the
 * handle alphabet — validateHandle and the comment @-mention parser/picker all build from it.
 */
export const HANDLE_CHARS = "a-z0-9._-";
export const HANDLE_MIN_LENGTH = 3;
export const HANDLE_MAX_LENGTH = 30;
const HANDLE_REGEX = new RegExp(`^[${HANDLE_CHARS}]{${HANDLE_MIN_LENGTH},${HANDLE_MAX_LENGTH}}$`);

/**
 * Strict handle validator: lowercase letters, numbers, periods, underscores, and hyphens, 3–30 chars.
 *
 * Replaces the old `validateUsername` (User-only, uppercase-tolerant, 3–20)
 * and the inline regex inside `validatePageData` (Page-only). One rule for
 * every handle holder so a User `foo` and a Page `foo` cannot exist
 * simultaneously and so URLs like `/Foo` aren't accepted at signup.
 *
 * Pairs with `generateHandle` in `lib/utils/handle.ts` (the forgiving
 * normalizer used to suggest a handle from free-text input).
 */
export function validateHandle(handle: string): boolean {
	if (!handle || typeof handle !== "string") return false;
	return HANDLE_REGEX.test(handle);
}

export function validatePassword(password: string): boolean {
	if (!password || typeof password !== "string") return false;
	// Minimum 8 characters
	return password.length >= 8;
}

export const PASSWORD_TOO_SHORT = "Password must be at least 8 characters long";
export const PASSWORDS_DONT_MATCH = "Passwords don't match";

/**
 * Client-side check for signup / reset: length first, then the two fields match.
 * Returns an error string or null. Confirm is UI-only; APIs still receive one password.
 */
export function validatePasswordPair(password: string, confirm: string): string | null {
	if (!validatePassword(password)) return PASSWORD_TOO_SHORT;
	if (password !== confirm) return PASSWORDS_DONT_MATCH;
	return null;
}

/** Raw invite token from URL (base64url); keep bounds to avoid abuse. */
export function validateInviteToken(token: unknown): token is string {
	if (typeof token !== "string") return false;
	const t = token.trim();
	return t.length >= 20 && t.length <= 256;
}

/**
 * Raw email-verification / password-reset token from a URL. Same base64url
 * format and bounds as invite tokens (all made by auth-tokens.ts generateRawToken).
 */
export const validateAuthToken = validateInviteToken;

export function validateProfileData(data: ProfileData): { valid: boolean; error?: string } {
	// All fields are optional, but if provided, validate their format

	if (data.displayName !== undefined && data.displayName !== null) {
		if (typeof data.displayName !== "string") {
			return { valid: false, error: "Display name must be a string" };
		}
		if (data.displayName.length > 100) {
			return { valid: false, error: "Display name must be 100 characters or less" };
		}
	}

	if (data.firstName !== undefined && data.firstName !== null) {
		if (typeof data.firstName !== "string") {
			return { valid: false, error: "First name must be a string" };
		}
		if (data.firstName.length > 50) {
			return { valid: false, error: "First name must be 50 characters or less" };
		}
	}

	if (data.middleName !== undefined && data.middleName !== null) {
		if (typeof data.middleName !== "string") {
			return { valid: false, error: "Middle name must be a string" };
		}
		if (data.middleName.length > 50) {
			return { valid: false, error: "Middle name must be 50 characters or less" };
		}
	}

	if (data.lastName !== undefined && data.lastName !== null) {
		if (typeof data.lastName !== "string") {
			return { valid: false, error: "Last name must be a string" };
		}
		if (data.lastName.length > 50) {
			return { valid: false, error: "Last name must be 50 characters or less" };
		}
	}

	if (data.headline !== undefined && data.headline !== null) {
		if (typeof data.headline !== "string") {
			return { valid: false, error: "Headline must be a string" };
		}
		if (data.headline.length > 200) {
			return { valid: false, error: "Headline must be 200 characters or less" };
		}
	}

	if (data.bio !== undefined && data.bio !== null) {
		if (typeof data.bio !== "string") {
			return { valid: false, error: "Bio must be a string" };
		}
		if (data.bio.length > 2000) {
			return { valid: false, error: "Bio must be 2000 characters or less" };
		}
	}

	if (data.interests !== undefined && data.interests !== null) {
		if (!Array.isArray(data.interests)) {
			return { valid: false, error: "Interests must be an array" };
		}
		// Validate each interest is a non-empty string
		for (const interest of data.interests) {
			if (typeof interest !== "string" || interest.trim().length === 0) {
				return { valid: false, error: "Each interest must be a non-empty string" };
			}
			if (interest.length > 50) {
				return { valid: false, error: "Each interest must be 50 characters or less" };
			}
		}
	}

	if (data.location !== undefined && data.location !== null) {
		if (typeof data.location !== "string") {
			return { valid: false, error: "Location must be a string" };
		}
		if (data.location.length > 100) {
			return { valid: false, error: "Location must be 100 characters or less" };
		}
	}

	return validateVisibilityPair(data);
}

/**
 * A profile's or page's two visibility fields, when sent. A profile can't be Invite only:
 * that's for one event, so it's refused here rather than saved as something else.
 */
function validateVisibilityPair(data: { profileVisibility?: unknown; contentVisibility?: unknown }): { valid: boolean; error?: string } {
	if (data.profileVisibility !== undefined && data.profileVisibility !== null) {
		if (data.profileVisibility !== "PUBLIC" && data.profileVisibility !== "PRIVATE") {
			return { valid: false, error: "profileVisibility must be PUBLIC or PRIVATE" };
		}
	}
	if (data.contentVisibility !== undefined && data.contentVisibility !== null) {
		if (!(PROFILE_SETTING_VISIBILITIES as readonly unknown[]).includes(data.contentVisibility)) {
			return { valid: false, error: `contentVisibility must be one of ${PROFILE_SETTING_VISIBILITIES.join(", ")}` };
		}
	}
	return { valid: true };
}

/**
 * Any zone Intl can format in, aliases included. A browser may report an alias
 * (Safari's `Asia/Kolkata`) that the server's `supportedValuesOf` list leaves out.
 */
export function isValidTimezone(tz: string): boolean {
	if (typeof tz !== "string" || tz.length === 0) return false;
	try {
		new Intl.DateTimeFormat("en-US", { timeZone: tz });
		return true;
	} catch {
		return false;
	}
}

/** End is optional; when set it must be after the start. */
export function validateEventTimes(start: Date, end?: Date | null): { valid: boolean; error?: string } {
	if (end == null) return { valid: true };
	if (!(end instanceof Date) || Number.isNaN(end.getTime())) {
		return { valid: false, error: "Event end must be a valid date" };
	}
	if (end.getTime() <= start.getTime()) {
		return { valid: false, error: "Event end must be after the start" };
	}
	return { valid: true };
}

function isValidFutureDate(value: Date | undefined | null): boolean {
	if (!value) return false;
	if (!(value instanceof Date) || Number.isNaN(value.getTime())) return false;
	return value.getTime() > Date.now();
}

export function validateEventData(data: EventCreateInput): { valid: boolean; error?: string } {
	if (!data.title || typeof data.title !== "string") {
		return { valid: false, error: "Event title is required" };
	}
	if (data.title.trim().length === 0) {
		return { valid: false, error: "Event title cannot be empty" };
	}
	if (data.title.length > 150) {
		return { valid: false, error: "Event title must be 150 characters or less" };
	}

	if (!data.content || typeof data.content !== "string") {
		return { valid: false, error: "Event content is required" };
	}
	if (data.content.trim().length === 0) {
		return { valid: false, error: "Event content cannot be empty" };
	}
	if (data.content.length > 5000) {
		return { valid: false, error: "Event content must be 5000 characters or less" };
	}

	if (!isValidFutureDate(data.eventDateTime)) {
		return { valid: false, error: "Event date must be in the future" };
	}

	const endCheck = validateEventTimes(data.eventDateTime, data.eventEndDateTime ?? null);
	if (!endCheck.valid) return endCheck;

	if (data.eventTimezone !== undefined && data.eventTimezone !== null) {
		if (typeof data.eventTimezone !== "string" || !isValidTimezone(data.eventTimezone)) {
			return { valid: false, error: "Invalid timezone" };
		}
	}

	// Location is optional (Partiful-style — an event can be published as "location TBD").
	// If provided, it must be a string within the length cap.
	if (data.location !== undefined && data.location !== null && data.location !== "") {
		if (typeof data.location !== "string") {
			return { valid: false, error: "Event location must be a string" };
		}
		if (data.location.length > 255) {
			return { valid: false, error: "Event location must be 255 characters or less" };
		}
	}

	if (data.tags) {
		if (!Array.isArray(data.tags)) {
			return { valid: false, error: "Event tags must be an array" };
		}
		if (data.tags.length > 10) {
			return { valid: false, error: "Maximum 10 tags allowed" };
		}
		for (const tag of data.tags) {
			if (typeof tag !== "string") {
				return { valid: false, error: "Each tag must be a string" };
			}
			const trimmedTag = tag.trim();
			if (trimmedTag.length === 0) {
				return { valid: false, error: "Event tags cannot be empty" };
			}
			if (trimmedTag.length > MAX_TAG_LENGTH) {
				return { valid: false, error: `Each event tag must be ${MAX_TAG_LENGTH} characters or less` };
			}
		}
	}

	if (data.latitude !== undefined && data.latitude !== null) {
		if (typeof data.latitude !== "number" || Number.isNaN(data.latitude)) {
			return { valid: false, error: "Latitude must be a number" };
		}
		if (data.latitude < -90 || data.latitude > 90) {
			return { valid: false, error: "Latitude must be between -90 and 90" };
		}
	}

	if (data.longitude !== undefined && data.longitude !== null) {
		if (typeof data.longitude !== "number" || Number.isNaN(data.longitude)) {
			return { valid: false, error: "Longitude must be a number" };
		}
		if (data.longitude < -180 || data.longitude > 180) {
			return { valid: false, error: "Longitude must be between -180 and 180" };
		}
	}

	return { valid: true };
}

/**
 * Finite, in-range geographic coordinate check (lat ∈ [-90, 90], lng ∈ [-180, 180]).
 * Single source of the bounds so `validateEventData` and `createEvent`'s lenient draft path agree.
 */
export function isValidCoordinate(latitude: number, longitude: number): boolean {
	return (
		Number.isFinite(latitude) &&
		Number.isFinite(longitude) &&
		latitude >= -90 &&
		latitude <= 90 &&
		longitude >= -180 &&
		longitude <= 180
	);
}

export function validateEventUpdateData(data: EventUpdateInput): { valid: boolean; error?: string } {
	if (data.title !== undefined) {
		if (typeof data.title !== "string" || data.title.length === 0) {
			return { valid: false, error: "Event title must be a non-empty string" };
		}
		if (data.title.length > 150) {
			return { valid: false, error: "Event title must be 150 characters or less" };
		}
	}

	if (data.content !== undefined) {
		if (typeof data.content !== "string" || data.content.trim().length === 0) {
			return { valid: false, error: "Event content must be a non-empty string" };
		}
		if (data.content.length > 5000) {
			return { valid: false, error: "Event content must be 5000 characters or less" };
		}
	}

	if (data.eventDateTime !== undefined && !isValidFutureDate(data.eventDateTime)) {
		return { valid: false, error: "Event date must be in the future" };
	}

	if (data.eventEndDateTime !== undefined && data.eventEndDateTime !== null) {
		const end = data.eventEndDateTime instanceof Date ? data.eventEndDateTime : new Date(data.eventEndDateTime);
		if (Number.isNaN(end.getTime())) {
			return { valid: false, error: "Event end must be a valid date" };
		}
		if (data.eventDateTime !== undefined) {
			const times = validateEventTimes(data.eventDateTime, end);
			if (!times.valid) return times;
		}
	}

	if (data.eventTimezone !== undefined && data.eventTimezone !== null) {
		if (typeof data.eventTimezone !== "string" || !isValidTimezone(data.eventTimezone)) {
			return { valid: false, error: "Invalid timezone" };
		}
	}

	// Location is optional (a TBD event). Blank or whitespace clears it; the write trims.
	// null is refused — the column is a required string, and the update calls `.trim()`.
	if (data.location !== undefined) {
		if (typeof data.location !== "string") {
			return { valid: false, error: "Event location must be a string" };
		}
		if (data.location.length > 255) {
			return { valid: false, error: "Event location must be 255 characters or less" };
		}
	}

	if (data.tags !== undefined) {
		if (!Array.isArray(data.tags)) {
			return { valid: false, error: "Event tags must be an array" };
		}
		if (data.tags.length > 10) {
			return { valid: false, error: "Maximum 10 tags allowed" };
		}
		for (const tag of data.tags) {
			if (typeof tag !== "string") {
				return { valid: false, error: "Each tag must be a string" };
			}
			const trimmedTag = tag.trim();
			if (trimmedTag.length === 0) {
				return { valid: false, error: "Event tags cannot be empty" };
			}
			if (trimmedTag.length > MAX_TAG_LENGTH) {
				return { valid: false, error: `Each event tag must be ${MAX_TAG_LENGTH} characters or less` };
			}
		}
	}

	if (data.latitude !== undefined) {
		if (data.latitude !== null && (typeof data.latitude !== "number" || Number.isNaN(data.latitude))) {
			return { valid: false, error: "Latitude must be a number or null" };
		}
	}

	if (data.longitude !== undefined) {
		if (data.longitude !== null && (typeof data.longitude !== "number" || Number.isNaN(data.longitude))) {
			return { valid: false, error: "Longitude must be a number or null" };
		}
	}

	if (data.capacity !== undefined && data.capacity !== null) {
		const n = typeof data.capacity === "number" ? data.capacity : Number(data.capacity);
		if (!Number.isInteger(n) || n < 1 || n > 10000) {
			return { valid: false, error: "Attendance limit must be a whole number from 1 to 10,000" };
		}
	}

	if (data.status !== undefined) {
		if (data.status !== "DRAFT" && data.status !== "PUBLISHED") {
			return { valid: false, error: "Status must be DRAFT or PUBLISHED" };
		}
	}

	// Event visibility is derived from the owning profile — not validated/accepted here.

	return { valid: true };
}

/**
 * Gate the DRAFT→PUBLISHED transition (INV-10): a published event must have a non-empty
 * title + content, a valid future date, and a timezone (location is optional — Partiful-style).
 * Callers merge the stored row with the incoming patch and pass the result, so a draft that was
 * created empty cannot be flipped to PUBLISHED without those fields being set. Starts from
 * validateEventData, then requires a zone.
 */
export function validateEventPublishable(event: EventPublishCheck): { valid: boolean; error?: string } {
	const merged: EventCreateInput = {
		title: event.title ?? "",
		content: event.content ?? "",
		// A missing date stays an invalid Date, so the future-date check refuses it.
		eventDateTime: event.eventDateTime ? new Date(event.eventDateTime) : new Date(NaN),
		eventEndDateTime: event.eventEndDateTime ? new Date(event.eventEndDateTime) : null,
		eventTimezone: event.eventTimezone ?? undefined,
		location: event.location ?? "",
		latitude: parseNumber(event.latitude),
		longitude: parseNumber(event.longitude),
		tags: event.tags ?? undefined,
	};
	const data = validateEventData(merged);
	if (!data.valid) return data;
	if (!merged.eventTimezone || !isValidTimezone(merged.eventTimezone)) {
		return { valid: false, error: "A timezone is required" };
	}
	return { valid: true };
}

/** An event as any caller holds it — a form's raw values, a parsed save, or a stored row. */
export type EventPublishCheck = {
	title?: string | null;
	content?: string | null;
	eventDateTime?: Date | string | null;
	eventEndDateTime?: Date | string | null;
	eventTimezone?: string | null;
	location?: string | null;
	latitude?: number | string | null;
	longitude?: number | string | null;
	tags?: string[] | null;
};

/** A number from form or query input. Blank, missing, or not a finite number → null. */
export function parseNumber(value: unknown): number | null {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string" && value.trim() !== "") {
		const parsed = Number(value);
		return Number.isFinite(parsed) ? parsed : null;
	}
	return null;
}

// RSVP validation utilities


export function validateRsvpData(data: RsvpCreateInput): { valid: boolean; error?: string } {
	if (!data.name || typeof data.name !== "string") {
		return { valid: false, error: "Name is required" };
	}
	if (data.name.trim().length === 0) {
		return { valid: false, error: "Name cannot be empty" };
	}
	if (data.name.length > 100) {
		return { valid: false, error: "Name must be 100 characters or less" };
	}

	if (!data.email || typeof data.email !== "string") {
		return { valid: false, error: "Email is required" };
	}
	if (!validateEmail(data.email)) {
		return { valid: false, error: "Invalid email address" };
	}

	if (!data.status || !ANSWER_STATUSES.includes(data.status as typeof ANSWER_STATUSES[number])) {
		return { valid: false, error: `Status must be ${ANSWER_STATUSES.join(", ")}` };
	}

	const guestCheck = validateRsvpGuests(data.guests);
	if (!guestCheck.valid) return guestCheck;

	return { valid: true };
}

/** Plus-one: at most one guest row; name optional, ≤100 chars when present. */
export function validateRsvpGuests(guests: RsvpCreateInput["guests"]): { valid: boolean; error?: string } {
	if (guests == null) return { valid: true };
	if (!Array.isArray(guests)) {
		return { valid: false, error: "Guests must be an array" };
	}
	if (guests.length > 1) {
		return { valid: false, error: "At most one plus-one guest is allowed" };
	}
	for (const guest of guests) {
		if (guest == null || typeof guest !== "object") {
			return { valid: false, error: "Invalid guest entry" };
		}
		if (guest.name != null) {
			if (typeof guest.name !== "string") {
				return { valid: false, error: "Guest name must be a string" };
			}
			if (guest.name.length > 100) {
				return { valid: false, error: "Guest name must be 100 characters or less" };
			}
		}
	}
	return { valid: true };
}

// Post validation utilities
// Reuses the same tag validation pattern as events

export function validatePostData(data: PostCreateInput): { valid: boolean; error?: string } {
	if (!data.content || typeof data.content !== "string") {
		return { valid: false, error: "Post content is required" };
	}
	if (data.content.trim().length === 0) {
		return { valid: false, error: "Post content cannot be empty" };
	}
	if (data.content.length > 10000) {
		return { valid: false, error: "Post content must be 10,000 characters or less" };
	}

	if (data.title !== undefined && data.title !== null) {
		if (typeof data.title !== "string") {
			return { valid: false, error: "Post title must be a string" };
		}
		if (data.title.length > 150) {
			return { valid: false, error: "Post title must be 150 characters or less" };
		}
	}

	if (data.tags) {
		if (!Array.isArray(data.tags)) {
			return { valid: false, error: "Post tags must be an array" };
		}
		if (data.tags.length > 10) {
			return { valid: false, error: "Maximum 10 tags allowed" };
		}
		for (const tag of data.tags) {
			if (typeof tag !== "string") {
				return { valid: false, error: "Each tag must be a string" };
			}
			const trimmedTag = tag.trim();
			if (trimmedTag.length === 0) {
				return { valid: false, error: "Post tags cannot be empty" };
			}
			if (trimmedTag.length > MAX_TAG_LENGTH) {
				return { valid: false, error: `Each post tag must be ${MAX_TAG_LENGTH} characters or less` };
			}
		}
	}

	return { valid: true };
}

export function validatePostUpdateData(data: PostUpdateInput): { valid: boolean; error?: string } {
	if (data.content !== undefined) {
		if (typeof data.content !== "string" || data.content.trim().length === 0) {
			return { valid: false, error: "Post content must be a non-empty string" };
		}
		if (data.content.length > 10000) {
			return { valid: false, error: "Post content must be 10,000 characters or less" };
		}
	}

	if (data.title !== undefined && data.title !== null) {
		if (typeof data.title !== "string") {
			return { valid: false, error: "Post title must be a string" };
		}
		if (data.title.length > 150) {
			return { valid: false, error: "Post title must be 150 characters or less" };
		}
	}

	if (data.tags !== undefined) {
		if (!Array.isArray(data.tags)) {
			return { valid: false, error: "Post tags must be an array" };
		}
		if (data.tags.length > 10) {
			return { valid: false, error: "Maximum 10 tags allowed" };
		}
		for (const tag of data.tags) {
			if (typeof tag !== "string") {
				return { valid: false, error: "Each tag must be a string" };
			}
			const trimmedTag = tag.trim();
			if (trimmedTag.length === 0) {
				return { valid: false, error: "Post tags cannot be empty" };
			}
			if (trimmedTag.length > MAX_TAG_LENGTH) {
				return { valid: false, error: `Each post tag must be ${MAX_TAG_LENGTH} characters or less` };
			}
		}
	}

	return { valid: true };
}

// One save of a post or event: the types it may send

const isAbsentOr = (check: (value: unknown) => boolean) => (value: unknown) => value === undefined || check(value);
const isString = (value: unknown) => typeof value === "string";
const isStringOrNull = (value: unknown) => value === null || typeof value === "string";
const isBoolean = (value: unknown) => typeof value === "boolean";
const isStringArray = (value: unknown) => Array.isArray(value) && value.every(isString);
const isNumberOrStringOrNull = (value: unknown) => value === null || typeof value === "number" || typeof value === "string";

const CONTENT_CHANGE_TYPES: Record<string, (value: unknown) => boolean> = {
	pageId: isAbsentOr((value) => value === null || (isString(value) && (value as string).length > 0)),
	asPageId: isAbsentOr((value) => value === null || (isString(value) && (value as string).length > 0)),
	showOnAuthorProfile: isAbsentOr(isBoolean),
	status: isAbsentOr((value) => value === "DRAFT" || value === "PUBLISHED"),
	pinned: isAbsentOr(isBoolean),
	contentVisibility: isAbsentOr(isContentVisibility),
	title: isAbsentOr(isStringOrNull),
	content: isAbsentOr(isString),
	tags: isAbsentOr(isStringArray),
	topics: isAbsentOr(isStringArray),
};

const EVENT_CHANGE_TYPES: Record<string, (value: unknown) => boolean> = {
	...CONTENT_CHANGE_TYPES,
	eventDateTime: isAbsentOr((value) => isString(value) || value instanceof Date),
	eventEndDateTime: isAbsentOr((value) => value === null || isString(value) || value instanceof Date),
	eventTimezone: isAbsentOr(isStringOrNull),
	location: isAbsentOr(isString),
	latitude: isAbsentOr(isNumberOrStringOrNull),
	longitude: isAbsentOr(isNumberOrStringOrNull),
	capacity: isAbsentOr((value) => value === null || isNumberOrStringOrNull(value)),
};

/**
 * The shape of a post or event save: where it's posted (`pageId`, `asPageId`, `showOnAuthorProfile`),
 * `status`, `pinned`, `contentVisibility`, and its text. Types only: lengths and the text rules are
 * validatePostUpdateData / validateEventUpdateData, and keys not listed here are the caller's to drop.
 */
export function validateContentChange(kind: "post" | "event", data: unknown): { valid: boolean; error?: string } {
	if (typeof data !== "object" || data === null || Array.isArray(data)) {
		return { valid: false, error: "Invalid update" };
	}
	const types = kind === "post" ? CONTENT_CHANGE_TYPES : EVENT_CHANGE_TYPES;
	const fields = data as Record<string, unknown>;
	const invalid = Object.keys(types).find((key) => !types[key](fields[key]));
	return invalid ? { valid: false, error: `Invalid update: ${invalid}` } : { valid: true };
}

// Message validation utilities

// Validate message content: required, non-empty, max 5000 characters
export function validateMessageContent(content: string): { valid: boolean; error?: string } {
	if (!content || typeof content !== "string") {
		return { valid: false, error: "Message content is required" };
	}
	if (content.trim().length === 0) {
		return { valid: false, error: "Message content cannot be empty" };
	}
	if (content.length > 5000) {
		return { valid: false, error: "Message content must be 5000 characters or less" };
	}
	return { valid: true };
}

/**
 * Validate a group's optional display name. `null`, `undefined`, or blank/whitespace-only all mean
 * "no name" (and clear it on rename) — the field is optional, so blank is never an error. A real name
 * must fit MAX_GROUP_NAME_LENGTH once trimmed.
 */
export function validateGroupName(name: unknown): { valid: boolean; error?: string } {
	if (name === null || name === undefined) return { valid: true };
	if (typeof name !== "string") return { valid: false, error: "Group name must be text" };
	if (name.trim().length > MAX_GROUP_NAME_LENGTH) {
		return { valid: false, error: `Group name must be ${MAX_GROUP_NAME_LENGTH} characters or less` };
	}
	return { valid: true };
}

/**
 * Validate a list of group member refs ({ type: "user" | "page", id }). Shape only — existence and the
 * participant cap (which depends on who is already in the group) are enforced in the server layer.
 */
export function validateGroupMemberRefs(members: unknown): { valid: boolean; error?: string; refs?: MessagingIdentityRef[] } {
	if (!Array.isArray(members) || members.length === 0) {
		return { valid: false, error: "Add at least one member" };
	}
	if (members.length > MAX_GROUP_PARTICIPANTS) {
		return { valid: false, error: `A group can have at most ${MAX_GROUP_PARTICIPANTS} members` };
	}
	const refs: MessagingIdentityRef[] = [];
	for (const m of members) {
		if (!m || typeof m !== "object") return { valid: false, error: "Invalid member" };
		const { type, id } = m as Record<string, unknown>;
		if ((type !== "user" && type !== "page") || typeof id !== "string" || id.length === 0) {
			return { valid: false, error: "Invalid member" };
		}
		refs.push({ type, id });
	}
	return { valid: true, refs };
}

/** Validate a comment body (required, non-empty, capped). Mirrors validateMessageContent. */
export function validateCommentContent(content: string): { valid: boolean; error?: string } {
	if (!content || typeof content !== "string") {
		return { valid: false, error: "Comment is required" };
	}
	if (content.trim().length === 0) {
		return { valid: false, error: "Comment cannot be empty" };
	}
	if (content.length > 5000) {
		return { valid: false, error: "Comment must be 5000 characters or less" };
	}
	return { valid: true };
}

// Page validation utilities

const SAVABLE_MEMBERSHIP_POLICIES = ["CLOSED", "INVITE_ONLY", "REQUEST_TO_JOIN"] as const;

/**
 * Membership settings shared by page create and page update.
 * OPEN exists in the enum for a later self-join feature and is rejected here.
 */
export function validateMembershipFields(data: {
	membershipPolicy?: unknown;
	allowMemberPosts?: unknown;
}): { valid: boolean; error?: string } {
	if (data.membershipPolicy !== undefined && data.membershipPolicy !== null) {
		if (data.membershipPolicy === "OPEN") {
			return { valid: false, error: "Open membership is not available yet" };
		}
		if (!SAVABLE_MEMBERSHIP_POLICIES.includes(data.membershipPolicy as (typeof SAVABLE_MEMBERSHIP_POLICIES)[number])) {
			return { valid: false, error: "Invalid membership policy" };
		}
	}
	if (data.allowMemberPosts !== undefined && typeof data.allowMemberPosts !== "boolean") {
		return { valid: false, error: "allowMemberPosts must be a boolean" };
	}
	return { valid: true };
}

export interface PageCreateData {
	name: string;
	handle: string;
	headline?: string;
	bio?: string;
	interests?: string[];
	location?: string;
	membershipPolicy?: MembershipPolicy;
	allowMemberPosts?: boolean;
}

export function validatePageData(data: PageCreateData): { valid: boolean; error?: string } {
	// Validate name: required, 1-100 characters
	if (!data.name || typeof data.name !== "string") {
		return { valid: false, error: "Page name is required" };
	}
	if (data.name.trim().length === 0) {
		return { valid: false, error: "Page name cannot be empty" };
	}
	if (data.name.length > 100) {
		return { valid: false, error: "Page name must be 100 characters or less" };
	}

	// Validate handle: required + format + reserved check.
	// Format rules in validateHandle (lowercase, alphanumeric + `-` + `_`,
	// 3–30 chars); reserved check protects top-level routes from collision.
	// Note: signup performs the equivalent format + reserved + uniqueness
	// trio inline (see api/auth/signup/route.ts) since ProfileData has no
	// handle field — handle creation/update happens at signup, not via
	// validateProfileData.
	if (!data.handle || typeof data.handle !== "string") {
		return { valid: false, error: "Page handle is required" };
	}
	if (!validateHandle(data.handle)) {
		return {
			valid: false,
			error: "Page handle must be 3–30 lowercase letters, numbers, periods, hyphens, or underscores",
		};
	}
	if (isReservedHandle(data.handle)) {
		return {
			valid: false,
			error: "That handle is reserved. Please choose another.",
		};
	}

	// Validate headline: optional, max 200 characters
	if (data.headline !== undefined && data.headline !== null) {
		if (typeof data.headline !== "string") {
			return { valid: false, error: "Headline must be a string" };
		}
		if (data.headline.length > 200) {
			return { valid: false, error: "Headline must be 200 characters or less" };
		}
	}

	// Validate bio: optional, max 2000 characters
	if (data.bio !== undefined && data.bio !== null) {
		if (typeof data.bio !== "string") {
			return { valid: false, error: "Bio must be a string" };
		}
		if (data.bio.length > 2000) {
			return { valid: false, error: "Bio must be 2000 characters or less" };
		}
	}

	// Validate interests: optional array, each interest 1-50 chars, max 10 interests
	if (data.interests !== undefined && data.interests !== null) {
		if (!Array.isArray(data.interests)) {
			return { valid: false, error: "Interests must be an array" };
		}
		if (data.interests.length > 10) {
			return { valid: false, error: "Maximum 10 interests allowed" };
		}
		for (const interest of data.interests) {
			if (typeof interest !== "string") {
				return { valid: false, error: "Each interest must be a string" };
			}
			const trimmedInterest = interest.trim();
			if (trimmedInterest.length === 0) {
				return { valid: false, error: "Interests cannot be empty" };
			}
			if (trimmedInterest.length > 50) {
				return { valid: false, error: "Each interest must be 50 characters or less" };
			}
		}
	}

	// Validate location: optional, max 100 characters
	if (data.location !== undefined && data.location !== null) {
		if (typeof data.location !== "string") {
			return { valid: false, error: "Location must be a string" };
		}
		if (data.location.length > 100) {
			return { valid: false, error: "Location must be 100 characters or less" };
		}
	}

	const membership = validateMembershipFields(data);
	if (!membership.valid) return membership;

	return { valid: true };
}

// Page update validation (for updating existing pages - excludes name and slug which cannot be changed)
export function validatePageUpdateData(data: {
	headline?: string | null;
	bio?: string | null;
	interests?: string[];
	location?: string | null;
	addressLine1?: string | null;
	addressLine2?: string | null;
	city?: string | null;
	state?: string | null;
	zip?: string | null;
	category?: string | null;
	avatarImageId?: string | null;
	profileVisibility?: ProfileVisibility | null;
	contentVisibility?: ContentVisibility | null;
	membershipPolicy?: MembershipPolicy | null;
	allowMemberPosts?: boolean | null;
}): { valid: boolean; error?: string } {
	// Validate headline: optional, max 200 characters
	if (data.headline !== undefined && data.headline !== null) {
		if (typeof data.headline !== "string") {
			return { valid: false, error: "Headline must be a string" };
		}
		if (data.headline.length > 200) {
			return { valid: false, error: "Headline must be 200 characters or less" };
		}
	}

	// Validate bio: optional, max 2000 characters
	if (data.bio !== undefined && data.bio !== null) {
		if (typeof data.bio !== "string") {
			return { valid: false, error: "Bio must be a string" };
		}
		if (data.bio.length > 2000) {
			return { valid: false, error: "Bio must be 2000 characters or less" };
		}
	}

	// Validate interests: optional array, each interest 1-50 chars, max 10 interests
	if (data.interests !== undefined && data.interests !== null) {
		if (!Array.isArray(data.interests)) {
			return { valid: false, error: "Interests must be an array" };
		}
		if (data.interests.length > 10) {
			return { valid: false, error: "Maximum 10 interests allowed" };
		}
		for (const interest of data.interests) {
			if (typeof interest !== "string") {
				return { valid: false, error: "Each interest must be a string" };
			}
			const trimmedInterest = interest.trim();
			if (trimmedInterest.length === 0) {
				return { valid: false, error: "Interests cannot be empty" };
			}
			if (trimmedInterest.length > 50) {
				return { valid: false, error: "Each interest must be 50 characters or less" };
			}
		}
	}

	// Validate location: optional, max 100 characters
	if (data.location !== undefined && data.location !== null) {
		if (typeof data.location !== "string") {
			return { valid: false, error: "Location must be a string" };
		}
		if (data.location.length > 100) {
			return { valid: false, error: "Location must be 100 characters or less" };
		}
	}

	// Validate address fields: optional, max 200 characters each
	if (data.addressLine1 !== undefined && data.addressLine1 !== null) {
		if (typeof data.addressLine1 !== "string") {
			return { valid: false, error: "Address line 1 must be a string" };
		}
		if (data.addressLine1.length > 200) {
			return { valid: false, error: "Address line 1 must be 200 characters or less" };
		}
	}

	if (data.addressLine2 !== undefined && data.addressLine2 !== null) {
		if (typeof data.addressLine2 !== "string") {
			return { valid: false, error: "Address line 2 must be a string" };
		}
		if (data.addressLine2.length > 200) {
			return { valid: false, error: "Address line 2 must be 200 characters or less" };
		}
	}

	if (data.city !== undefined && data.city !== null) {
		if (typeof data.city !== "string") {
			return { valid: false, error: "City must be a string" };
		}
		if (data.city.length > 100) {
			return { valid: false, error: "City must be 100 characters or less" };
		}
	}

	if (data.state !== undefined && data.state !== null) {
		if (typeof data.state !== "string") {
			return { valid: false, error: "State must be a string" };
		}
		if (data.state.length > 100) {
			return { valid: false, error: "State must be 100 characters or less" };
		}
	}

	if (data.zip !== undefined && data.zip !== null) {
		if (typeof data.zip !== "string") {
			return { valid: false, error: "ZIP code must be a string" };
		}
		if (data.zip.length > 20) {
			return { valid: false, error: "ZIP code must be 20 characters or less" };
		}
	}

	// Validate parent topic: optional, max 100 characters
	if (data.category !== undefined && data.category !== null) {
		if (typeof data.category !== "string") {
			return { valid: false, error: "Parent topic must be a string" };
		}
		if (data.category.length > 100) {
			return { valid: false, error: "Parent topic must be 100 characters or less" };
		}
	}

	// avatarImageId validation - just check it's a string if provided
	if (data.avatarImageId !== undefined && data.avatarImageId !== null) {
		if (typeof data.avatarImageId !== "string") {
			return { valid: false, error: "Avatar image ID must be a string" };
		}
	}

	const visibility = validateVisibilityPair(data);
	if (!visibility.valid) return visibility;

	const membership = validateMembershipFields(data);
	if (!membership.valid) return membership;

	return { valid: true };
}
