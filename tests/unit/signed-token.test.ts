/**
 * signed-token.ts: purpose-prefixed HMAC tokens. Unsubscribe uses an empty purpose so
 * existing tokens stay byte-identical; a calendar token must not verify as unsubscribe.
 */
import { describe, test, expect } from "vitest";

process.env.UNSUBSCRIBE_SECRET = "test-unsub-secret";
const { signToken, verifyToken, signCalendarToken, verifyCalendarToken, signRsvpToken, verifyRsvpToken, signInviteToken, verifyInviteToken } = await import("@/lib/utils/server/signed-token");
const { signUnsubscribeToken, verifyUnsubscribeToken } = await import("@/lib/utils/server/unsubscribe-token");

describe("signed tokens", () => {
	test("unsubscribe tokens stay byte-identical to the pre-extraction algorithm", () => {
		const pinned = "eyJ1IjoiYWxpY2UiLCJwIjpudWxsfQ.oo5NC-JjYV8YmGhv4c_Om-GMTlH6AuU2K-k_rkj1oa4";
		expect(signUnsubscribeToken({ recipientUserId: "alice", contextPageId: null })).toBe(pinned);
		expect(verifyUnsubscribeToken(pinned)).toEqual({ recipientUserId: "alice", contextPageId: null });
	});

	test("a calendar token round-trips the event id", () => {
		const token = signCalendarToken("evt-1");
		expect(verifyCalendarToken(token)).toEqual({ e: "evt-1" });
	});

	test("a token for one purpose does not verify as another", () => {
		const unsub = signUnsubscribeToken({ recipientUserId: "alice", contextPageId: null });
		const ics = signCalendarToken("evt-1");
		const rsvp = signRsvpToken("evt-1", "r1");
		expect(verifyCalendarToken(unsub)).toBeNull();
		expect(verifyUnsubscribeToken(ics)).toBeNull();
		expect(verifyRsvpToken(ics)).toBeNull();
		expect(verifyCalendarToken(rsvp)).toBeNull();
		expect(verifyToken("ics", unsub)).toBeNull();
		expect(verifyToken("", ics)).toBeNull();
	});

	test("an RSVP token round-trips event and rsvp ids", () => {
		const token = signRsvpToken("evt-1", "r1");
		expect(verifyRsvpToken(token)).toEqual({ e: "evt-1", r: "r1" });
	});

	test("an invite token round-trips event and invite ids, and is not an RSVP token", () => {
		const invite = signInviteToken("evt-1", "inv-1");
		expect(verifyInviteToken(invite)).toEqual({ e: "evt-1", i: "inv-1" });
		expect(verifyRsvpToken(invite)).toBeNull();
		expect(verifyInviteToken(signRsvpToken("evt-1", "r1"))).toBeNull();
		expect(verifyInviteToken(invite.slice(0, -2) + "xx")).toBeNull();
	});

	test("a tampered calendar payload is rejected", () => {
		const token = signCalendarToken("evt-1");
		const [, sig] = token.split(".");
		const forged = `${Buffer.from(JSON.stringify({ e: "evt-2" })).toString("base64url")}.${sig}`;
		expect(verifyCalendarToken(forged)).toBeNull();
	});

	test("a calendar token carries only the event id", () => {
		const [encoded] = signCalendarToken("evt-1").split(".");
		expect(JSON.parse(Buffer.from(encoded, "base64url").toString())).toEqual({ e: "evt-1" });
	});

	test("a calendar link signed with the old k field still verifies", () => {
		expect(verifyCalendarToken(signToken("ics", { k: "ics", e: "evt-1" }))).toEqual({ e: "evt-1" });
	});
});
