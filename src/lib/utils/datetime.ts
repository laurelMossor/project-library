import { isValidTimezone } from "@/lib/validations";

export const EVENT_TIMEZONE_OPTIONS = [
	{ label: "Pacific", value: "America/Los_Angeles" },
	{ label: "Mountain", value: "America/Denver" },
	{ label: "Central", value: "America/Chicago" },
	{ label: "Eastern", value: "America/New_York" },
	{ label: "Alaska", value: "America/Anchorage" },
	{ label: "Hawaii", value: "Pacific/Honolulu" },
	{ label: "UTC", value: "UTC" },
] as const;

export const DEFAULT_EVENT_TIMEZONE = "America/Los_Angeles";

/** The browser's IANA zone. Pacific only when the browser can't say. */
export function detectBrowserTimezone(): string {
	try {
		const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
		if (detected && isValidTimezone(detected)) return detected;
	} catch {
		// fall through
	}
	return DEFAULT_EVENT_TIMEZONE;
}

/** The picker's zones, plus `current` when it isn't one of them (e.g. a browser zone outside the list). */
export function timezoneOptions(current: string): { label: string; value: string }[] {
	const options: { label: string; value: string }[] = [...EVENT_TIMEZONE_OPTIONS];
	if (current && !options.some((o) => o.value === current)) {
		options.push({ label: current.replaceAll("_", " "), value: current });
	}
	return options;
}

/** The `YYYY-MM-DDTHH:mm` wall clock of an instant in a zone — a datetime-local input's value. */
export function toZonedInputValue(date: Date | string, timezone: string): string {
	const d = typeof date === "string" ? new Date(date) : date;
	const parts = new Intl.DateTimeFormat("en-CA", {
		timeZone: timezone,
		year: "numeric", month: "2-digit", day: "2-digit",
		hour: "2-digit", minute: "2-digit",
		hour12: false,
	}).formatToParts(d);
	const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
	const hour = get("hour") === "24" ? "00" : get("hour");
	return `${get("year")}-${get("month")}-${get("day")}T${hour}:${get("minute")}`;
}

/** The zone's offset from UTC (ms) at an instant. */
function offsetAt(ms: number, timezone: string): number {
	const parts = new Intl.DateTimeFormat("en-US", {
		timeZone: timezone,
		year: "numeric", month: "numeric", day: "numeric",
		hour: "numeric", minute: "numeric", second: "numeric",
		hour12: false,
	}).formatToParts(new Date(ms));
	const get = (type: string) => {
		const v = parseInt(parts.find((p) => p.type === type)?.value ?? "0", 10);
		return type === "hour" && v === 24 ? 0 : v;
	};
	const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
	return asUtc - Math.floor(ms / 1000) * 1000;
}

/**
 * The instant a `YYYY-MM-DDTHH:mm` wall clock names in a zone. The offset is read at the
 * candidate instant, not at the wall clock read as UTC, so a time across a DST change lands
 * right. A time in the spring-forward gap moves forward; a repeated fall-back time takes the first.
 */
export function zonedInputToInstant(value: string, timezone: string): Date {
	const [datePart, timePart] = value.split("T");
	const [year, month, day] = (datePart ?? "").split("-").map(Number);
	const [hour, minute] = (timePart ?? "").split(":").map(Number);
	const wall = Date.UTC(year, month - 1, day, hour, minute);
	if (Number.isNaN(wall)) return new Date(NaN);
	const o1 = offsetAt(wall, timezone);
	const guess = wall - o1;
	const o2 = offsetAt(guess, timezone);
	if (o2 === o1) return new Date(guess);
	const alt = wall - o2;
	return toZonedInputValue(new Date(alt), timezone) === value ? new Date(alt) : new Date(guess);
}

/** Wall-clock event time in the stored IANA timezone (e.g. America/Los_Angeles). */
export const formatDateTime = (date: Date | string, timezone: string): string => {
	const dateObj = typeof date === "string" ? new Date(date) : date;

	const formatted = dateObj.toLocaleString("en-US", {
		timeZone: timezone,
		month: "short",
		day: "numeric",
		year: "numeric",
		hour: "numeric",
		minute: "2-digit",
		hour12: true,
	});

	const tzAbbr = new Intl.DateTimeFormat("en-US", {
		timeZone: timezone,
		timeZoneName: "short",
	}).formatToParts(dateObj).find(p => p.type === "timeZoneName")?.value ?? "";

	return `${formatted} ${tzAbbr}`;
};

/**
 * Absolute date and time for an instant, in the viewer's local timezone.
 * Client-only — pair with `<LocalDate>` so SSR never renders a localized string.
 */
export const formatInstantAbsolute = (date: Date | string): string => {
	const dateObj = typeof date === "string" ? new Date(date) : date;
	const month = dateObj.toLocaleString("en-US", { month: "short" });
	const day = dateObj.getDate();
	const year = dateObj.getFullYear();
	const hour = dateObj.getHours();
	const minute = dateObj.getMinutes();
	const ampm = hour >= 12 ? "PM" : "AM";
	const displayHour = hour % 12 || 12;
	const displayMinute = minute.toString().padStart(2, "0");

	return `${month} ${day}, ${year} at ${displayHour}:${displayMinute} ${ampm}`;
};

/**
 * Short relative time for recent activity ("Just now", "5m ago", "3h ago", "2d ago"),
 * falling back to an absolute date past a week. Client-only (reads `now`) — call it from
 * effects/rendered lists, not SSR, to avoid hydration mismatch.
 */
export const formatRelativeTime = (date: Date | string): string => {
	const then = typeof date === "string" ? new Date(date) : date;
	const diffMs = new Date().getTime() - then.getTime();
	const diffMins = Math.floor(diffMs / 60000);
	const diffHours = Math.floor(diffMs / 3600000);
	const diffDays = Math.floor(diffMs / 86400000);

	if (diffMins < 1) return "Just now";
	if (diffMins < 60) return `${diffMins}m ago`;
	if (diffHours < 24) return `${diffHours}h ago`;
	if (diffDays < 7) return `${diffDays}d ago`;
	return formatInstantAbsolute(then);
};
