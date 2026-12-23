import { describe, test, expect } from "vitest";
import { eventEmailSubject, type EventEmailProps } from "@/lib/utils/server/email/templates/EventEmail";
import { eventInviteSubject } from "@/lib/utils/server/email/templates/EventInviteEmail";

function base(overrides: Partial<EventEmailProps> = {}): EventEmailProps {
	return {
		kind: "confirmation",
		eventTitle: "Zine night",
		when: "Sat, Dec 12 · 7 PM PST",
		eventUrl: "https://example.com/events/1",
		...overrides,
	};
}

describe("eventEmailSubject", () => {
	test("confirmation headings follow status", () => {
		expect(eventEmailSubject(base({ status: "GOING" }))).toBe("You're going to Zine night");
		expect(eventEmailSubject(base({ status: "MAYBE" }))).toBe("You're a maybe for Zine night");
		expect(eventEmailSubject(base({ status: "CANT_MAKE_IT" }))).toBe("You're not going to Zine night");
		expect(eventEmailSubject(base({ status: "WAITLIST" }))).toBe("You're on the waitlist for Zine night");
	});

	test("other kinds name the event", () => {
		expect(eventEmailSubject(base({ kind: "spot_opened" }))).toBe("A spot opened — you're going to Zine night");
		expect(eventEmailSubject(base({ kind: "update" }))).toBe("Update on Zine night");
		expect(eventEmailSubject(base({ kind: "changed" }))).toBe("Zine night changed its time or place");
		expect(eventEmailSubject(base({ kind: "cancelled" }))).toBe("Zine night was cancelled");
		expect(eventEmailSubject(base({ kind: "reminder" }))).toBe("Reminder: Zine night is coming up");
	});
});

describe("eventInviteSubject", () => {
	test("names the inviter and the event", () => {
		expect(eventInviteSubject("Ana", "Zine night")).toBe("Ana invited you to Zine night on The Project Library");
	});
});
