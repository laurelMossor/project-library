import { describe, test, expect } from "vitest";
import { render } from "@react-email/components";
import { EventEmail, eventEmailSubject, type EventEmailProps } from "@/lib/utils/server/email/templates/EventEmail";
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

	test("an untitled event is called \"the event\"", () => {
		expect(eventEmailSubject(base({ kind: "cancelled", eventTitle: "" }))).toBe("the event was cancelled");
	});
});

describe("EventEmail body", () => {
	const html = (props: EventEmailProps) => render(EventEmail(props));

	test("the calendar line shows only when both calendar links are set", async () => {
		expect(await html(base({ googleUrl: "https://g", icsUrl: "https://i" }))).toContain("Add to calendar");
		expect(await html(base({ googleUrl: "https://g", icsUrl: null }))).not.toContain("Add to calendar");
	});

	test("greets by name when one is given", async () => {
		expect(await html(base({ name: "Ana B." }))).toMatch(/Hi (<!-- -->)?Ana B\.(<!-- -->)?,/);
		expect(await html(base())).not.toContain("Hi ");
	});

	test("links read as words, not raw URLs", async () => {
		const out = await html(base({ manageUrl: "https://example.com/manage?t=abc" }));
		expect(out).toContain("View the event");
		expect(out).toContain("Change your RSVP");
		expect(out).not.toContain(">https://example.com/events/1<");
		expect(out).not.toContain(">https://example.com/manage?t=abc<");
	});
});

describe("eventInviteSubject", () => {
	test("names the inviter and the event", () => {
		expect(eventInviteSubject("Ana", "Zine night")).toBe("Ana invited you to Zine night on The Project Library");
	});
});
