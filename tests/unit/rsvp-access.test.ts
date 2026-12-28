import { describe, test, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/utils/server/prisma", () => ({
	prisma: { rsvp: { findFirst: vi.fn() }, eventInvite: { findFirst: vi.fn() } },
}));
vi.mock("next/headers", () => ({
	cookies: vi.fn(),
}));

process.env.UNSUBSCRIBE_SECRET = "test-unsub-secret";

const { signRsvpToken, signInviteToken } = await import("@/lib/utils/server/signed-token");
const {
	eventLinkCookieExpires, rsvpManageLink, getAnonymousRsvp, recognizeRsvpFromToken,
	inviteLink, recognizeInviteFromToken, recognizedInviteId, setCookieFromLink,
} = await import("@/lib/utils/server/rsvp-access");
const { cookies } = await import("next/headers");
const { prisma } = await import("@/lib/utils/server/prisma");

describe("rsvp-access", () => {
	test("cookie expires 30 days after the event ends", () => {
		const start = new Date("2026-01-01T18:00:00Z");
		const end = new Date("2026-01-01T20:00:00Z");
		expect(eventLinkCookieExpires(start, end).getTime()).toBe(end.getTime() + 30 * 24 * 60 * 60 * 1000);
	});

	test("manage link carries a signed rsvp token", () => {
		const href = rsvpManageLink("evt-1", "r1");
		expect(href).toContain("/events/evt-1/rsvp?t=");
		expect(href).toContain(encodeURIComponent(signRsvpToken("evt-1", "r1")));
	});

	test("getAnonymousRsvp is null without a cookie", async () => {
		vi.mocked(cookies).mockResolvedValue({ get: () => undefined } as never);
		expect(await getAnonymousRsvp("evt-1")).toBeNull();
		expect(prisma.rsvp.findFirst).not.toHaveBeenCalled();
	});

	test("getAnonymousRsvp loads the cookie's RSVP for this event", async () => {
		vi.mocked(cookies).mockResolvedValue({
			get: () => ({ value: signRsvpToken("evt-1", "r1") }),
		} as never);
		vi.mocked(prisma.rsvp.findFirst).mockResolvedValue({ id: "r1", name: "Ana" } as never);

		const row = await getAnonymousRsvp("evt-1");
		expect(row).toMatchObject({ id: "r1" });
		expect(prisma.rsvp.findFirst).toHaveBeenCalledWith(
			expect.objectContaining({ where: { id: "r1", eventId: "evt-1", userId: null } }),
		);
	});

	test("recognizeRsvpFromToken loads an anonymous RSVP for this event", async () => {
		vi.mocked(prisma.rsvp.findFirst).mockResolvedValue({
			id: "r1",
			event: { eventDateTime: new Date(), eventEndDateTime: null },
		} as never);
		const row = await recognizeRsvpFromToken("evt-1", signRsvpToken("evt-1", "r1"));
		expect(row).toMatchObject({ id: "r1" });
		expect(prisma.rsvp.findFirst).toHaveBeenCalledWith(
			expect.objectContaining({ where: { id: "r1", eventId: "evt-1", userId: null } }),
		);
	});

	test("recognizeRsvpFromToken ignores a member RSVP token", async () => {
		vi.mocked(prisma.rsvp.findFirst).mockResolvedValue(null);
		expect(await recognizeRsvpFromToken("evt-1", signRsvpToken("evt-1", "member-rsvp"))).toBeNull();
		expect(prisma.rsvp.findFirst).toHaveBeenCalledWith(
			expect.objectContaining({ where: { id: "member-rsvp", eventId: "evt-1", userId: null } }),
		);
	});

	test("a cookie for a different event is ignored", async () => {
		vi.mocked(cookies).mockResolvedValue({
			get: () => ({ value: signRsvpToken("other", "r1") }),
		} as never);
		expect(await getAnonymousRsvp("evt-1")).toBeNull();
		expect(prisma.rsvp.findFirst).not.toHaveBeenCalled();
	});
});

describe("invite links (§5.2)", () => {
	test("the emailed link carries a signed invite token", () => {
		const href = inviteLink("evt-1", "inv-1");
		expect(href).toContain("/events/evt-1/invite?t=");
		expect(href).toContain(encodeURIComponent(signInviteToken("evt-1", "inv-1")));
	});

	test("a token is recognized only for a live invite to this event", async () => {
		vi.mocked(prisma.eventInvite.findFirst).mockResolvedValue(null);
		expect(await recognizeInviteFromToken("evt-1", signInviteToken("evt-1", "inv-removed"))).toBeNull();
		expect(prisma.eventInvite.findFirst).toHaveBeenCalledWith(
			expect.objectContaining({ where: { id: "inv-removed", eventId: "evt-1", cancelledAt: null } }),
		);
	});

	test("a token for another event, an RSVP token, or no token is not looked up", async () => {
		expect(await recognizeInviteFromToken("evt-1", signInviteToken("other", "inv-1"))).toBeNull();
		expect(await recognizeInviteFromToken("evt-1", signRsvpToken("evt-1", "inv-1"))).toBeNull();
		expect(await recognizeInviteFromToken("evt-1", null)).toBeNull();
		expect(prisma.eventInvite.findFirst).not.toHaveBeenCalled();
	});

	test("the invite cookie names its invite; a forged one names nothing", async () => {
		vi.mocked(cookies).mockResolvedValue({
			get: (name: string) => (name === "invite" ? { value: signInviteToken("evt-1", "inv-1") } : undefined),
		} as never);
		expect(await recognizedInviteId()).toBe("inv-1");
		vi.mocked(cookies).mockResolvedValue({ get: () => ({ value: "forged.token" }) } as never);
		expect(await recognizedInviteId()).toBeNull();
	});
});

beforeEach(() => {
	vi.clearAllMocks();
});

describe("setCookieFromLink", () => {
	const event = { eventDateTime: new Date("2099-01-01T18:00:00Z"), eventEndDateTime: null };

	test("an RSVP link sets the rsvp cookie, scoped to the event", async () => {
		const set = vi.fn();
		vi.mocked(cookies).mockResolvedValue({ set } as never);
		vi.mocked(prisma.rsvp.findFirst).mockResolvedValue({ id: "r1", event } as never);

		await setCookieFromLink("rsvp", "evt-1", signRsvpToken("evt-1", "r1"));

		expect(set).toHaveBeenCalledWith("rsvp", signRsvpToken("evt-1", "r1"), expect.objectContaining({ path: "/events/evt-1", httpOnly: true }));
	});

	test("an invite link sets the invite cookie", async () => {
		const set = vi.fn();
		vi.mocked(cookies).mockResolvedValue({ set } as never);
		vi.mocked(prisma.eventInvite.findFirst).mockResolvedValue({ id: "inv-1", event } as never);

		await setCookieFromLink("invite", "evt-1", signInviteToken("evt-1", "inv-1"));

		expect(set).toHaveBeenCalledWith("invite", signInviteToken("evt-1", "inv-1"), expect.objectContaining({ path: "/events/evt-1" }));
	});

	test("a bad token sets nothing", async () => {
		const set = vi.fn();
		vi.mocked(cookies).mockResolvedValue({ set } as never);

		await setCookieFromLink("rsvp", "evt-1", "forged.token");
		await setCookieFromLink("invite", "evt-1", null);

		expect(set).not.toHaveBeenCalled();
	});
});
