import { describe, test, expect } from "vitest";
import {
  validateEmail,
  parseEmailList,
  validateHandle,
  validatePassword,
  validatePasswordPair,
  PASSWORD_TOO_SHORT,
  PASSWORDS_DONT_MATCH,
  validateMessageContent,
  validatePostData,
  validateEventData,
  validateEventPublishable,
  validateEventTimes,
  validateEventUpdateData,
  validatePageData,
  validatePageUpdateData,
  validateProfileData,
  isValidCoordinate,
  validateGroupName,
  validateGroupMemberRefs,
  isValidTimezone,
  parseNumber,
} from "@/lib/validations";
import { generateHandle, handleFromName, nameFromHandle, sanitizeHandleTyping } from "@/lib/utils/handle";
import { MAX_GROUP_NAME_LENGTH, MAX_GROUP_PARTICIPANTS } from "@/lib/const/messaging";

// ---------------------------------------------------------------------------
// parseEmailList (the invite-by-email field)
// ---------------------------------------------------------------------------
describe("parseEmailList", () => {
  test("splits on commas, spaces, semicolons, and newlines; normalizes and dedupes", () => {
    expect(parseEmailList(" A@x.com, b@x.com;c@x.com\nd@x.com  a@X.com,, ")).toEqual({
      valid: ["a@x.com", "b@x.com", "c@x.com", "d@x.com"],
      invalid: [],
    });
  });

  test("collects invalid entries separately", () => {
    expect(parseEmailList("a@x.com, nope, also@bad")).toEqual({ valid: ["a@x.com"], invalid: ["nope", "also@bad"] });
  });

  test("empty input → nothing", () => {
    expect(parseEmailList("  ,  ")).toEqual({ valid: [], invalid: [] });
  });
});

// ---------------------------------------------------------------------------
// validateEmail
// ---------------------------------------------------------------------------
describe("validateEmail", () => {
  test("accepts a valid email", () => {
    expect(validateEmail("user@example.com")).toBe(true);
  });

  test("accepts email with subdomain", () => {
    expect(validateEmail("user@mail.example.com")).toBe(true);
  });

  test("rejects missing @", () => {
    expect(validateEmail("userexample.com")).toBe(false);
  });

  test("rejects missing domain", () => {
    expect(validateEmail("user@")).toBe(false);
  });

  test("rejects missing TLD", () => {
    expect(validateEmail("user@example")).toBe(false);
  });

  test("rejects empty string", () => {
    expect(validateEmail("")).toBe(false);
  });

  test("rejects whitespace-only", () => {
    expect(validateEmail("   ")).toBe(false);
  });

  test("rejects email with spaces", () => {
    expect(validateEmail("user @example.com")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// validateHandle (strict — does NOT normalize)
// ---------------------------------------------------------------------------
describe("validateHandle", () => {
  test("accepts exactly 3 characters (minimum)", () => {
    expect(validateHandle("abc")).toBe(true);
  });

  test("accepts exactly 30 characters (maximum)", () => {
    expect(validateHandle("a".repeat(30))).toBe(true);
  });

  test("rejects 2 characters (below minimum)", () => {
    expect(validateHandle("ab")).toBe(false);
  });

  test("rejects 31 characters (above maximum)", () => {
    expect(validateHandle("a".repeat(31))).toBe(false);
  });

  test("accepts lowercase alphanumeric, underscores, hyphens", () => {
    expect(validateHandle("user_name-123")).toBe(true);
  });

  test("accepts periods (matches the seeded `alice.example` handle format)", () => {
    expect(validateHandle("alice.example")).toBe(true);
  });

  test("rejects uppercase letters (must be normalized first)", () => {
    expect(validateHandle("UserName")).toBe(false);
  });

  test("rejects spaces", () => {
    expect(validateHandle("user name")).toBe(false);
  });

  test("rejects special characters", () => {
    expect(validateHandle("user@name")).toBe(false);
  });

  test("rejects empty string", () => {
    expect(validateHandle("")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// generateHandle (forgiving — normalizes free-text input into a candidate)
// ---------------------------------------------------------------------------
describe("generateHandle", () => {
  test("lowercases input", () => {
    expect(generateHandle("Spats Improv")).toBe("spats-improv");
  });

  test("strips special characters by replacing with hyphens", () => {
    expect(generateHandle("Mary's Pottery!")).toBe("mary-s-pottery");
  });

  test("collapses runs of hyphens", () => {
    expect(generateHandle("foo   bar")).toBe("foo-bar");
    expect(generateHandle("foo!!!bar")).toBe("foo-bar");
  });

  test("trims leading/trailing hyphens and underscores", () => {
    expect(generateHandle("---foo---")).toBe("foo");
    expect(generateHandle("___foo___")).toBe("foo");
    expect(generateHandle("-_-foo-_-")).toBe("foo");
  });

  test("preserves underscores in the middle", () => {
    expect(generateHandle("user_name")).toBe("user_name");
  });

  test("preserves digits", () => {
    expect(generateHandle("user123")).toBe("user123");
  });

  test("caps at 30 characters", () => {
    expect(generateHandle("a".repeat(50))).toBe("a".repeat(30));
  });

  test("output of generateHandle on reasonable input passes validateHandle", () => {
    const candidate = generateHandle("Portland Makers Guild");
    expect(candidate).toBe("portland-makers-guild");
    expect(validateHandle(candidate)).toBe(true);
  });

  test("can produce strings shorter than the validator minimum (caller must check)", () => {
    // generateHandle is forgiving; callers pair it with validateHandle.
    expect(generateHandle("!!")).toBe("");
    expect(validateHandle(generateHandle("!!"))).toBe(false);
  });

  test("keeps periods and still collapses hyphen runs", () => {
    expect(generateHandle("Dr. Who")).toBe("dr.-who");
    expect(generateHandle("alice.example")).toBe("alice.example");
    expect(generateHandle("foo   bar")).toBe("foo-bar");
    expect(validateHandle(generateHandle("Dr. Who"))).toBe(true);
  });
});

describe("handleFromName / nameFromHandle", () => {
  test("a name becomes the same slug generateHandle would", () => {
    expect(handleFromName("Dr. Who")).toBe("dr.-who");
    expect(handleFromName("Portland Makers Guild")).toBe(generateHandle("Portland Makers Guild"));
  });

  test("a handle becomes the page name only once it is a legal handle", () => {
    expect(nameFromHandle("Foo!!")).toBe("foo");
    expect(nameFromHandle("Dr. Who")).toBe("dr.-who");
    expect(nameFromHandle("ab")).toBeNull();
    expect(nameFromHandle("!!")).toBeNull();
  });
});

describe("sanitizeHandleTyping", () => {
  test("drops characters outside the handle alphabet", () => {
    expect(sanitizeHandleTyping("Foo!!")).toBe("foo");
    expect(sanitizeHandleTyping("foo bar")).toBe("foobar");
    expect(sanitizeHandleTyping("!!")).toBe("");
  });

  test("keeps an in-progress separator", () => {
    expect(sanitizeHandleTyping("foo-")).toBe("foo-");
    expect(sanitizeHandleTyping("alice.example")).toBe("alice.example");
  });
});

// ---------------------------------------------------------------------------
// validatePassword
// ---------------------------------------------------------------------------
describe("validatePassword", () => {
  test("accepts exactly 8 characters (minimum)", () => {
    expect(validatePassword("12345678")).toBe(true);
  });

  test("accepts long passwords", () => {
    expect(validatePassword("a".repeat(100))).toBe(true);
  });

  test("rejects 7 characters (below minimum)", () => {
    expect(validatePassword("1234567")).toBe(false);
  });

  test("rejects empty string", () => {
    expect(validatePassword("")).toBe(false);
  });
});

describe("validatePasswordPair", () => {
  test("accepts matching passwords of 8+ characters", () => {
    expect(validatePasswordPair("password123", "password123")).toBe(null);
  });

  test("rejects short passwords before checking match", () => {
    expect(validatePasswordPair("short", "short")).toBe(PASSWORD_TOO_SHORT);
    expect(validatePasswordPair("short", "other")).toBe(PASSWORD_TOO_SHORT);
  });

  test("rejects a mismatch when the password is long enough", () => {
    expect(validatePasswordPair("password123", "password124")).toBe(PASSWORDS_DONT_MATCH);
  });
});

// ---------------------------------------------------------------------------
// validateMessageContent
// ---------------------------------------------------------------------------
describe("validateMessageContent", () => {
  test("accepts valid content", () => {
    expect(validateMessageContent("Hello there")).toEqual({ valid: true });
  });

  test("rejects empty string", () => {
    expect(validateMessageContent("")).toMatchObject({ valid: false });
  });

  test("rejects whitespace-only", () => {
    expect(validateMessageContent("   ")).toMatchObject({ valid: false });
  });

  test("rejects content over 5000 characters", () => {
    expect(validateMessageContent("a".repeat(5001))).toMatchObject({ valid: false });
  });

  test("accepts content at exactly 5000 characters", () => {
    expect(validateMessageContent("a".repeat(5000))).toEqual({ valid: true });
  });
});

// ---------------------------------------------------------------------------
// validatePostData
// ---------------------------------------------------------------------------
describe("validatePostData", () => {
  test("accepts valid post with content only", () => {
    expect(validatePostData({ content: "Some content" })).toEqual({ valid: true });
  });

  test("accepts post with optional title", () => {
    expect(validatePostData({ content: "Content", title: "My title" })).toEqual({ valid: true });
  });

  test("rejects missing content", () => {
    expect(validatePostData({ content: "" })).toMatchObject({ valid: false });
  });

  test("rejects content over 10000 characters", () => {
    expect(validatePostData({ content: "a".repeat(10001) })).toMatchObject({ valid: false });
  });

  test("rejects title over 150 characters", () => {
    expect(validatePostData({ content: "ok", title: "a".repeat(151) })).toMatchObject({ valid: false });
  });

  test("rejects more than 10 tags", () => {
    const tags = Array.from({ length: 11 }, (_, i) => `tag${i}`);
    expect(validatePostData({ content: "ok", tags })).toMatchObject({ valid: false });
  });

  test("rejects empty tag in array", () => {
    expect(validatePostData({ content: "ok", tags: ["valid", ""] })).toMatchObject({ valid: false });
  });
});

// ---------------------------------------------------------------------------
// validateEventData
// ---------------------------------------------------------------------------
describe("validateEventData", () => {
  const futureDate = new Date(Date.now() + 86_400_000); // tomorrow

  test("accepts valid event data", () => {
    expect(validateEventData({
      title: "My Event",
      content: "Event details",
      eventDateTime: futureDate,
      location: "Portland, OR",
    })).toEqual({ valid: true });
  });

  test("rejects missing title", () => {
    expect(validateEventData({
      title: "",
      content: "Details",
      eventDateTime: futureDate,
      location: "Portland, OR",
    })).toMatchObject({ valid: false });
  });

  test("rejects missing content", () => {
    expect(validateEventData({
      title: "Event",
      content: "",
      eventDateTime: futureDate,
      location: "Portland, OR",
    })).toMatchObject({ valid: false });
  });

  test("rejects past date", () => {
    expect(validateEventData({
      title: "Event",
      content: "Details",
      eventDateTime: new Date(2000, 1, 1),
      location: "Portland, OR",
    })).toMatchObject({ valid: false });
  });

  test("accepts a missing location (optional — Partiful-style)", () => {
    expect(validateEventData({
      title: "Event",
      content: "Details",
      eventDateTime: futureDate,
      location: "",
    })).toEqual({ valid: true });
  });

  test("rejects title over 150 characters", () => {
    expect(validateEventData({
      title: "a".repeat(151),
      content: "Details",
      eventDateTime: futureDate,
      location: "Portland, OR",
    })).toMatchObject({ valid: false });
  });

  test("rejects more than 10 tags", () => {
    const tags = Array.from({ length: 11 }, (_, i) => `tag${i}`);
    expect(validateEventData({
      title: "Event",
      content: "Details",
      eventDateTime: futureDate,
      location: "Portland, OR",
      tags,
    })).toMatchObject({ valid: false });
  });

  test("accepts in-range coordinates", () => {
    expect(validateEventData({
      title: "Event",
      content: "Details",
      eventDateTime: futureDate,
      location: "Portland, OR",
      latitude: 45.52,
      longitude: -122.68,
    })).toEqual({ valid: true });
  });

  test("accepts omitted coordinates (optional)", () => {
    expect(validateEventData({
      title: "Event",
      content: "Details",
      eventDateTime: futureDate,
      location: "Portland, OR",
    })).toEqual({ valid: true });
  });

  test("rejects out-of-range latitude", () => {
    for (const latitude of [91, -91]) {
      expect(validateEventData({
        title: "Event",
        content: "Details",
        eventDateTime: futureDate,
        location: "Portland, OR",
        latitude,
        longitude: 0,
      })).toMatchObject({ valid: false });
    }
  });

  test("rejects out-of-range longitude", () => {
    for (const longitude of [181, -181]) {
      expect(validateEventData({
        title: "Event",
        content: "Details",
        eventDateTime: futureDate,
        location: "Portland, OR",
        latitude: 0,
        longitude,
      })).toMatchObject({ valid: false });
    }
  });

  test("accepts an end after the start", () => {
    expect(validateEventData({
      title: "Event",
      content: "Details",
      eventDateTime: futureDate,
      eventEndDateTime: new Date(futureDate.getTime() + 2 * 60 * 60_000),
      location: "Portland, OR",
    })).toEqual({ valid: true });
  });

  test("rejects an end at or before the start", () => {
    expect(validateEventData({
      title: "Event",
      content: "Details",
      eventDateTime: futureDate,
      eventEndDateTime: futureDate,
      location: "Portland, OR",
    })).toMatchObject({ valid: false, error: "Event end must be after the start" });
  });
});

describe("validateEventTimes", () => {
  const start = new Date("2026-12-13T03:00:00.000Z");

  test("allows a missing end", () => {
    expect(validateEventTimes(start, null)).toEqual({ valid: true });
  });

  test("rejects an end that is not after the start", () => {
    expect(validateEventTimes(start, start)).toMatchObject({ valid: false });
    expect(validateEventTimes(start, new Date(start.getTime() - 1))).toMatchObject({ valid: false });
  });
});

// ---------------------------------------------------------------------------
// isValidCoordinate
// ---------------------------------------------------------------------------
describe("isValidCoordinate", () => {
  test("accepts in-range pairs including the bounds", () => {
    expect(isValidCoordinate(0, 0)).toBe(true);
    expect(isValidCoordinate(90, 180)).toBe(true);
    expect(isValidCoordinate(-90, -180)).toBe(true);
  });

  test("rejects out-of-range and non-finite values", () => {
    expect(isValidCoordinate(91, 0)).toBe(false);
    expect(isValidCoordinate(0, 181)).toBe(false);
    expect(isValidCoordinate(-91, 0)).toBe(false);
    expect(isValidCoordinate(0, -181)).toBe(false);
    expect(isValidCoordinate(NaN, 0)).toBe(false);
    expect(isValidCoordinate(0, Infinity)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// validateEventPublishable (INV-10 — DRAFT→PUBLISHED gate)
// ---------------------------------------------------------------------------

describe("validateEventPublishable", () => {
  const futureDate = new Date(Date.now() + 86_400_000);

  test("accepts a complete event with a timezone", () => {
    expect(validateEventPublishable({
      title: "Ready", content: "Details", eventDateTime: futureDate, eventTimezone: "America/Los_Angeles", location: "Portland, OR",
    })).toEqual({ valid: true });
  });

  test("accepts a location-less event (title + content + future date + timezone is enough)", () => {
    expect(validateEventPublishable({
      title: "Ready", content: "Details", eventDateTime: futureDate, eventTimezone: "America/Los_Angeles", location: "",
    })).toEqual({ valid: true });
  });

  test("rejects publishing without a timezone", () => {
    expect(validateEventPublishable({
      title: "Ready", content: "Details", eventDateTime: futureDate, location: "Portland, OR",
    })).toMatchObject({ valid: false, error: "A timezone is required" });
  });

  test("rejects an empty draft being published (blank title + content)", () => {
    expect(validateEventPublishable({
      title: "", content: "", eventDateTime: new Date(0), location: "",
    })).toMatchObject({ valid: false });
  });

  test("rejects publishing an event whose date has lapsed", () => {
    expect(validateEventPublishable({
      title: "Stale", content: "Details", eventDateTime: new Date(2000, 1, 1), location: "Portland, OR",
    })).toMatchObject({ valid: false });
  });

  test("takes raw form values: nulls, a string date and a string latitude", () => {
    expect(validateEventPublishable({
      title: "Ready", content: "Details", eventDateTime: futureDate.toISOString(), eventEndDateTime: null,
      eventTimezone: "America/Los_Angeles", location: null, latitude: "45.5", longitude: "-122.6", tags: null,
    })).toEqual({ valid: true });
  });

  test("a missing date is refused", () => {
    expect(validateEventPublishable({
      title: "Ready", content: "Details", eventTimezone: "America/Los_Angeles",
    })).toMatchObject({ valid: false, error: "Event date must be in the future" });
  });
});

describe("parseNumber", () => {
  test("blank and missing input is null, not 0", () => {
    expect(parseNumber("")).toBeNull();
    expect(parseNumber("   ")).toBeNull();
    expect(parseNumber(null)).toBeNull();
    expect(parseNumber(undefined)).toBeNull();
  });

  test("numbers and numeric strings parse", () => {
    expect(parseNumber(3)).toBe(3);
    expect(parseNumber("1.5")).toBe(1.5);
  });

  test("anything not finite is null", () => {
    expect(parseNumber(NaN)).toBeNull();
    expect(parseNumber("abc")).toBeNull();
    expect(parseNumber(Infinity)).toBeNull();
  });
});

describe("validateEventUpdateData", () => {
  test("accepts a blank or whitespace location (TBD)", () => {
    expect(validateEventUpdateData({ location: "" })).toEqual({ valid: true });
    expect(validateEventUpdateData({ location: "   " })).toEqual({ valid: true });
  });

  test("rejects a location over 255 characters", () => {
    expect(validateEventUpdateData({ location: "x".repeat(256) })).toMatchObject({ valid: false });
  });

  test("accepts a real timezone and rejects a fake one", () => {
    expect(validateEventUpdateData({ eventTimezone: "America/Los_Angeles" })).toEqual({ valid: true });
    expect(validateEventUpdateData({ eventTimezone: "Nope" })).toMatchObject({
      valid: false,
      error: "Invalid timezone",
    });
  });
});

// ---------------------------------------------------------------------------
// validatePageData
// ---------------------------------------------------------------------------
describe("profile and page visibility", () => {
  // Invite only is for one event. A profile or page asking for it is refused, not saved as Followers only.
  test("a profile can't be Invite only", () => {
    expect(validateProfileData({ contentVisibility: "INVITE_ONLY" } as never)).toEqual({
      valid: false,
      error: "contentVisibility must be one of LISTED, UNLISTED, FOLLOWERS_ONLY",
    });
  });

  test("a page can't be Invite only", () => {
    expect(validatePageUpdateData({ contentVisibility: "INVITE_ONLY" } as never))
      .toMatchObject({ valid: false, error: "contentVisibility must be one of LISTED, UNLISTED, FOLLOWERS_ONLY" });
  });

  test("Followers only and Private are accepted", () => {
    expect(validateProfileData({ profileVisibility: "PRIVATE", contentVisibility: "FOLLOWERS_ONLY" } as never)).toEqual({ valid: true });
  });

  test("an unknown Profile Visibility is refused", () => {
    expect(validatePageUpdateData({ profileVisibility: "SECRET" } as never))
      .toMatchObject({ valid: false, error: "profileVisibility must be PUBLIC or PRIVATE" });
  });
});

describe("validatePageData", () => {
  test("accepts valid page data", () => {
    expect(validatePageData({ name: "Portland Makers", handle: "portland-makers" })).toEqual({ valid: true });
  });

  test("rejects missing name", () => {
    expect(validatePageData({ name: "", handle: "portland-makers" })).toMatchObject({ valid: false });
  });

  test("rejects missing handle", () => {
    expect(validatePageData({ name: "Portland Makers", handle: "" })).toMatchObject({ valid: false });
  });

  test("rejects handle shorter than 3 characters", () => {
    expect(validatePageData({ name: "PM", handle: "pm" })).toMatchObject({ valid: false });
  });

  test("rejects handle with uppercase letters", () => {
    expect(validatePageData({ name: "Portland Makers", handle: "Portland-Makers" })).toMatchObject({ valid: false });
  });

  test("rejects handle with spaces", () => {
    expect(validatePageData({ name: "Portland Makers", handle: "portland makers" })).toMatchObject({ valid: false });
  });

  test("rejects handle over 30 characters", () => {
    expect(validatePageData({ name: "Long", handle: "a".repeat(31) })).toMatchObject({ valid: false });
  });

  // Note: leading/trailing hyphens are now allowed by the unified validateHandle
  // regex (matches `[a-z0-9_-]{3,30}`). Callers that want strict no-edge-hyphen
  // semantics should normalize input via generateHandle first, which strips them.
  test("accepts handle with leading hyphen (unified validator allows it)", () => {
    expect(validatePageData({ name: "Portland Makers", handle: "-portland" })).toEqual({ valid: true });
  });

  test("rejects reserved handle (matches RESERVED_HANDLES)", () => {
    const result = validatePageData({ name: "Explore", handle: "explore" });
    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/reserved/i);
  });

  test("rejects reserved single-letter handle", () => {
    expect(validatePageData({ name: "P", handle: "p" })).toMatchObject({ valid: false });
  });

  test("uppercase reserved word is rejected by the format gate, before the reserved check", () => {
    // "API" fails the handle format (uppercase) before isReservedHandle is reached,
    // so this documents validator ordering — NOT case-insensitive reserved matching,
    // which is covered directly in reserved-handles.test.ts (isReservedHandle("API")).
    expect(validatePageData({ name: "Api", handle: "API" })).toMatchObject({ valid: false });
  });
});

describe("validateGroupName", () => {
	test("no name (null/undefined) is allowed — groups can be unnamed", () => {
		expect(validateGroupName(null).valid).toBe(true);
		expect(validateGroupName(undefined).valid).toBe(true);
	});
	test("blank / whitespace-only is fine — it means no name (the field is optional)", () => {
		expect(validateGroupName("").valid).toBe(true);
		expect(validateGroupName("   ").valid).toBe(true);
	});
	test("over the length cap is rejected; at the cap is fine", () => {
		expect(validateGroupName("x".repeat(MAX_GROUP_NAME_LENGTH)).valid).toBe(true);
		expect(validateGroupName("x".repeat(MAX_GROUP_NAME_LENGTH + 1)).valid).toBe(false);
	});
	test("non-string is rejected", () => {
		expect(validateGroupName(42).valid).toBe(false);
	});
});

describe("validateGroupMemberRefs", () => {
	test("accepts user and page refs", () => {
		const r = validateGroupMemberRefs([{ type: "user", id: "u1" }, { type: "page", id: "p1" }]);
		expect(r.valid).toBe(true);
		expect(r.refs).toEqual([{ type: "user", id: "u1" }, { type: "page", id: "p1" }]);
	});
	test("rejects empty, non-array, and malformed refs", () => {
		expect(validateGroupMemberRefs([]).valid).toBe(false);
		expect(validateGroupMemberRefs("u1").valid).toBe(false);
		expect(validateGroupMemberRefs([{ type: "robot", id: "x" }]).valid).toBe(false);
		expect(validateGroupMemberRefs([{ type: "user", id: "" }]).valid).toBe(false);
	});
	test("rejects more refs than the participant cap", () => {
		const refs = Array.from({ length: MAX_GROUP_PARTICIPANTS + 1 }, (_, i) => ({ type: "user", id: `u${i}` }));
		expect(validateGroupMemberRefs(refs).valid).toBe(false);
	});
});

describe("isValidTimezone", () => {
	test("accepts canonical zones and aliases a browser may report", () => {
		expect(isValidTimezone("America/Los_Angeles")).toBe(true);
		expect(isValidTimezone("Asia/Kolkata")).toBe(true);
		expect(isValidTimezone("Asia/Calcutta")).toBe(true);
	});
	test("refuses junk", () => {
		expect(isValidTimezone("Mars/Olympus_Mons")).toBe(false);
		expect(isValidTimezone("")).toBe(false);
	});
});

describe("attendance limit", () => {
	test("a fraction is refused with a readable message", () => {
		expect(validateEventUpdateData({ capacity: 2.5 })).toEqual({
			valid: false,
			error: "Attendance limit must be a whole number from 1 to 10,000",
		});
		expect(validateEventUpdateData({ capacity: 0 }).valid).toBe(false);
		expect(validateEventUpdateData({ capacity: 12 }).valid).toBe(true);
	});
});
