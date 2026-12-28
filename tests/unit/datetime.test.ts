import { describe, test, expect, vi } from "vitest";
import {
	detectBrowserTimezone,
	EVENT_TIMEZONE_OPTIONS,
	formatInstantAbsolute,
	timezoneOptions,
	toZonedInputValue,
	zonedInputToInstant,
} from "@/lib/utils/datetime";

describe("formatInstantAbsolute", () => {
	test("produces MMM D, YYYY at H:MM AM/PM in local time", () => {
		const date = new Date("2026-08-10T12:00:00.000Z");
		expect(formatInstantAbsolute(date)).toMatch(/Aug 10, 2026 at \d{1,2}:\d{2} (AM|PM)/);
	});
});

describe("zonedInputToInstant", () => {
	const LA = "America/Los_Angeles";

	test("a wall time just after spring-forward lands at the PDT instant", () => {
		// Sun Mar 14 2027 is the day DST starts: 9:00 AM is PDT (UTC-7).
		expect(zonedInputToInstant("2027-03-14T09:00", LA).toISOString()).toBe("2027-03-14T16:00:00.000Z");
	});

	test("a wall time just after fall-back lands at the PST instant", () => {
		// Sun Nov 7 2027 is the day DST ends: 9:00 AM is PST (UTC-8).
		expect(zonedInputToInstant("2027-11-07T09:00", LA).toISOString()).toBe("2027-11-07T17:00:00.000Z");
		expect(zonedInputToInstant("2027-11-07T03:00", LA).toISOString()).toBe("2027-11-07T11:00:00.000Z");
	});

	test("a time in the spring-forward gap moves forward an hour", () => {
		expect(toZonedInputValue(zonedInputToInstant("2027-03-14T02:30", LA), LA)).toBe("2027-03-14T03:30");
	});

	test("a repeated fall-back time takes the first occurrence (PDT)", () => {
		expect(zonedInputToInstant("2027-11-07T01:30", LA).toISOString()).toBe("2027-11-07T08:30:00.000Z");
	});

	test("round-trips in every offered zone", () => {
		for (const { value: tz } of EVENT_TIMEZONE_OPTIONS) {
			for (const wall of ["2027-01-15T19:00", "2027-07-04T09:30"]) {
				expect(toZonedInputValue(zonedInputToInstant(wall, tz), tz)).toBe(wall);
			}
		}
	});
});

describe("detectBrowserTimezone and timezoneOptions", () => {
	test("keeps a browser zone outside the list instead of defaulting to Pacific", () => {
		const spy = vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ timeZone: "Asia/Kolkata" } as Intl.ResolvedDateTimeFormatOptions);
		expect(detectBrowserTimezone()).toBe("Asia/Kolkata");
		spy.mockRestore();
	});

	test("adds the current zone to the options when it isn't listed", () => {
		expect(timezoneOptions("Asia/Kolkata").at(-1)).toEqual({ label: "Asia/Kolkata", value: "Asia/Kolkata" });
		expect(timezoneOptions("America/New_York")).toHaveLength(EVENT_TIMEZONE_OPTIONS.length);
		expect(timezoneOptions("America/Argentina/Buenos_Aires").at(-1)?.label).toBe("America/Argentina/Buenos Aires");
	});
});
