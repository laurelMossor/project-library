/**
 * getViewerRsvp: what the RSVP form starts from. A member is matched by account email and
 * prefilled even with no RSVP; a guest only through this browser's cookie; a draft gets nothing.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/utils/server/prisma", () => ({
	prisma: { rsvp: { findUnique: vi.fn(), count: vi.fn() } },
}));
vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: vi.fn(), headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/utils/server/user", () => ({ getUserById: vi.fn(), publicUserEmbedFields: {} }));
vi.mock("@/lib/utils/server/rsvp-access", () => ({
	getAnonymousRsvp: vi.fn(),
	clearRsvpCookie: vi.fn(),
	eventLinkCookieExpires: vi.fn(),
	setRsvpCookie: vi.fn(),
}));

import { getViewerRsvp } from "@/lib/utils/server/rsvp";
import { prisma } from "@/lib/utils/server/prisma";
import { getUserById } from "@/lib/utils/server/user";
import { getAnonymousRsvp } from "@/lib/utils/server/rsvp-access";

const published = { id: "ev1", status: "PUBLISHED" };
const sam = {
	id: "sam",
	handle: "sam",
	displayName: "Sam",
	email: "Sam@Example.com",
	avatarImageId: null,
	avatarImage: null,
};
const rsvpRow = (over: Record<string, unknown> = {}) => ({
	id: "r1",
	name: "Ana",
	email: "ana@x.com",
	status: "GOING",
	guests: [{ id: "g1", name: "Bo" }],
	statusChangedAt: new Date("2026-01-01T00:00:00Z"),
	...over,
});

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(getUserById).mockResolvedValue(sam as never);
});

describe("getViewerRsvp", () => {
	test("a draft event prefills nothing", async () => {
		expect(await getViewerRsvp({ id: "ev1", status: "DRAFT" }, "sam")).toBeNull();
		expect(getUserById).not.toHaveBeenCalled();
	});

	test("a member's RSVP is found by their account email", async () => {
		vi.mocked(prisma.rsvp.findUnique).mockResolvedValue(rsvpRow() as never);

		const viewer = await getViewerRsvp(published, "sam");

		expect(prisma.rsvp.findUnique).toHaveBeenCalledWith(expect.objectContaining({
			where: { eventId_email: { eventId: "ev1", email: "sam@example.com" } },
		}));
		expect(viewer).toMatchObject({
			name: "Sam",
			email: "Sam@Example.com",
			status: "GOING",
			hasPlusOne: true,
			guestName: "Bo",
			waitlistPosition: null,
			member: { id: "sam" },
			recognizedName: null,
		});
	});

	test("a member with no RSVP still gets their name and email", async () => {
		vi.mocked(prisma.rsvp.findUnique).mockResolvedValue(null);
		expect(await getViewerRsvp(published, "sam")).toMatchObject({
			name: "Sam",
			status: null,
			hasPlusOne: false,
			guestName: null,
			member: { id: "sam" },
		});
	});

	test("a waitlisted member gets their place in line", async () => {
		vi.mocked(prisma.rsvp.findUnique).mockResolvedValue(rsvpRow({ status: "WAITLIST", guests: [] }) as never);
		vi.mocked(prisma.rsvp.count).mockResolvedValue(3);
		expect((await getViewerRsvp(published, "sam"))?.waitlistPosition).toBe(3);
	});

	test("a guest is recognized through the cookie", async () => {
		vi.mocked(getAnonymousRsvp).mockResolvedValue(rsvpRow({ guests: [] }) as never);
		expect(await getViewerRsvp(published, null)).toMatchObject({
			name: "Ana",
			email: "ana@x.com",
			status: "GOING",
			member: null,
			recognizedName: "Ana",
		});
	});

	test("a guest this browser doesn't know gets nothing", async () => {
		vi.mocked(getAnonymousRsvp).mockResolvedValue(null);
		expect(await getViewerRsvp(published, null)).toBeNull();
	});
});
