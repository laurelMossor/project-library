/**
 * Events-release races the plan named: last waitlist spot, RSVP vs cancel,
 * concurrent reminder claims, and two hosts removing each other.
 */
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { prisma } from "@/lib/utils/server/prisma";
import {
	createEvent, addEventHost, removeEventHost, cancelEvent, inviteToEvent, sendPendingEventInvites, updateEvent,
} from "@/lib/utils/server/event";
import { emitActivity } from "@/lib/utils/server/activity";
import { createOrUpdateRsvp } from "@/lib/utils/server/rsvp";
import { sendDueEventReminders } from "@/lib/utils/server/event-news";
import { personalViewer } from "@/lib/utils/server/visibility";
import { resetDatabase } from "../helpers/reset-db";

vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));
vi.mock("next/server", () => ({ after: () => undefined }));
vi.mock("@/lib/utils/server/activity", () => ({ emitActivity: vi.fn(async () => {}) }));
vi.mock("@/lib/utils/server/email/emails", () => ({
	sendEventEmails: vi.fn(async () => ({ ok: true })),
	sendEventInviteEmails: vi.fn(async () => ({ ok: true })),
}));

const WHEN = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
let n = 0;

async function makeUser() {
	n += 1;
	const handle = `evcon${n}`;
	return prisma.user.create({
		data: {
			email: `${handle}@example.com`,
			passwordHash: "test",
			handle,
			displayName: handle,
			contentVisibility: "LISTED",
			profileVisibility: "PUBLIC",
			emailVerified: new Date(),
			setupCompletedAt: new Date(),
		},
		select: { id: true },
	});
}

function viewer(userId: string) {
	return { ...personalViewer(userId, []), userId };
}

async function publishedEvent(userId: string, extra: { capacity?: number; eventDateTime?: Date } = {}) {
	const id = await createEvent(userId, {
		title: `Race ${n}`,
		content: "Come",
		eventDateTime: extra.eventDateTime ?? WHEN,
		eventTimezone: "America/Los_Angeles",
		location: "Hall",
		isDraft: false,
	});
	if (extra.capacity != null) {
		await prisma.event.update({ where: { id }, data: { capacity: extra.capacity } });
	}
	return id;
}

beforeAll(async () => {
	await resetDatabase(process.env.DATABASE_URL!);
});

afterAll(async () => {
	await prisma.$disconnect();
});

describe("event concurrency", () => {
	test("two Going RSVPs racing the last spot: one Going, one Waitlist", async () => {
		const host = await makeUser();
		const id = await publishedEvent(host.id, { capacity: 1 });
		const [a, b] = await Promise.all([
			createOrUpdateRsvp(id, { name: "Ana", email: `ana${n}@x.com`, status: "GOING" }),
			createOrUpdateRsvp(id, { name: "Bea", email: `bea${n}@x.com`, status: "GOING" }),
		]);
		expect([a.rsvp.status, b.rsvp.status].sort()).toEqual(["GOING", "WAITLIST"]);
	});

	test("RSVP against cancel: the event ends cancelled, and a late RSVP is refused", async () => {
		const host = await makeUser();
		const id = await publishedEvent(host.id);
		const results = await Promise.allSettled([
			createOrUpdateRsvp(id, { name: "Ana", email: `late${n}@x.com`, status: "GOING" }),
			cancelEvent(viewer(host.id), id),
		]);
		const event = await prisma.event.findUniqueOrThrow({ where: { id }, select: { cancelledAt: true } });
		expect(event.cancelledAt).not.toBeNull();
		const rsvps = await prisma.rsvp.findMany({ where: { eventId: id } });
		expect(rsvps.length).toBeLessThanOrEqual(1);
		if (rsvps.length === 0) {
			const rsvpResult = results.find((row) => row.status === "rejected");
			expect(rsvpResult?.status).toBe("rejected");
			expect(String((rsvpResult as PromiseRejectedResult).reason)).toMatch(/cancelled/i);
		}
	});

	test("concurrent reminder claims notify once", async () => {
		const host = await makeUser();
		const start = new Date(Date.now() + 60 * 60 * 1000);
		const id = await publishedEvent(host.id, { eventDateTime: start });
		const now = new Date();
		const [first, second] = await Promise.all([
			sendDueEventReminders(now),
			sendDueEventReminders(now),
		]);
		expect(first.claimed + second.claimed).toBe(1);
		const row = await prisma.event.findUniqueOrThrow({ where: { id }, select: { reminderSentAt: true } });
		expect(row.reminderSentAt).not.toBeNull();
	});

	test("two hosts removing each other leave exactly one", async () => {
		const a = await makeUser();
		const b = await makeUser();
		const id = await publishedEvent(a.id);
		await addEventHost(viewer(a.id), id, b.id);
		await Promise.allSettled([
			removeEventHost(viewer(a.id), id, b.id),
			removeEventHost(viewer(b.id), id, a.id),
		]);
		const remaining = await prisma.permission.count({
			where: { resourceId: id, resourceType: "EVENT", role: "HOST" },
		});
		expect(remaining).toBe(1);
	});

	test("publishing twice at once sends each waiting invite once (§5.7)", async () => {
		const host = await makeUser();
		const guest = await makeUser();
		const id = await createEvent(host.id, {
			title: "Draft party", content: "Come", eventDateTime: WHEN, eventTimezone: "America/Los_Angeles",
			location: "Hall", isDraft: true,
		});
		await inviteToEvent(viewer(host.id), id, { userId: guest.id });
		expect(invitedBells(guest.id)).toBe(0);

		await Promise.allSettled([
			updateEvent(viewer(host.id), id, { status: "PUBLISHED" }),
			updateEvent(viewer(host.id), id, { status: "PUBLISHED" }),
		]);
		await sendPendingEventInvites(id);

		expect((await prisma.event.findUniqueOrThrow({ where: { id }, select: { status: true } })).status).toBe("PUBLISHED");
		expect(invitedBells(guest.id)).toBe(1);
		expect(await prisma.eventInvite.count({ where: { eventId: id, notifiedAt: { not: null } } })).toBe(1);
	});

	test("publishing a draft through updateEvent sends the invites waiting on it (§5.7)", async () => {
		const host = await makeUser();
		const guest = await makeUser();
		const id = await createEvent(host.id, {
			title: "Draft picnic", content: "Come", eventDateTime: WHEN, eventTimezone: "America/Los_Angeles",
			location: "Park", isDraft: true,
		});
		await inviteToEvent(viewer(host.id), id, { userId: guest.id });
		expect(invitedBells(guest.id)).toBe(0);

		await updateEvent(viewer(host.id), id, { status: "PUBLISHED" });

		expect(invitedBells(guest.id)).toBe(1);
		expect(await prisma.eventInvite.count({ where: { eventId: id, notifiedAt: { not: null } } })).toBe(1);
	});
});

function invitedBells(recipientId: string) {
	return vi.mocked(emitActivity).mock.calls.filter(
		([kind, , recipient]) => kind === "event.invited" && (recipient as { id: string }).id === recipientId,
	).length;
}
