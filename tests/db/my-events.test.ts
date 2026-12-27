/**
 * The Events home lists: what a profile hosts, is invited to, and is going to.
 */
import { beforeAll, describe, expect, test, vi } from "vitest";

vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));
import { prisma } from "@/lib/utils/server/prisma";
import { addEventHost, createEvent, getEvents, getMyEvents, inviteToEvent } from "@/lib/utils/server/event";
import { getHostedEventIds } from "@/lib/utils/server/permission";
import { pageViewer, personalViewer } from "@/lib/utils/server/visibility";
import type { ContentVisibility, PermissionRole, RsvpStatus } from "@prisma/client";
import type { EventItem } from "@/lib/types/event";
import { resetDatabase } from "../helpers/reset-db";

const NOW = new Date("2030-06-01T12:00:00.000Z");
const SOON = new Date("2030-06-10T18:00:00.000Z");
const PAST = new Date("2030-05-01T18:00:00.000Z");
let n = 0;

async function makeUser() {
	n += 1;
	const handle = `mine${n}`;
	return prisma.user.create({
		data: {
			email: `${handle}@example.com`,
			passwordHash: "test",
			handle,
			displayName: handle,
			contentVisibility: "LISTED",
			profileVisibility: "PUBLIC",
			emailVerified: new Date(),
		},
		select: { id: true, email: true },
	});
}

async function makePage(ownerId: string, role: PermissionRole = "ADMIN") {
	n += 1;
	const page = await prisma.page.create({
		data: { createdByUserId: ownerId, name: `Mine page ${n}`, handle: `minepage${n}`, contentVisibility: "LISTED" },
		select: { id: true },
	});
	await prisma.permission.create({ data: { userId: ownerId, resourceId: page.id, resourceType: "PAGE", role } });
	return page;
}

/** The viewer as the app builds it: hosted events included. */
async function me(userId: string, roles: { pageId: string; role: PermissionRole }[] = []) {
	return { ...personalViewer(userId, roles, await getHostedEventIds(userId)), userId };
}

type EventOptions = {
	draft?: boolean;
	visibility?: ContentVisibility;
	start?: Date;
	end?: Date | null;
	asPageId?: string;
};

async function makeEvent(userId: string, title: string, options: EventOptions = {}) {
	const id = await createEvent(userId, {
		title,
		content: "Come",
		eventDateTime: SOON,
		eventTimezone: "America/Los_Angeles",
		location: "Hall",
		isDraft: options.draft,
		...(options.asPageId ? { asPageId: options.asPageId, pageId: options.asPageId } : {}),
	});
	// Set directly: a past start or end can't go through the publish validation.
	await prisma.event.update({
		where: { id },
		data: { contentVisibility: options.visibility, eventDateTime: options.start, eventEndDateTime: options.end },
	});
	return id;
}

async function rsvp(eventId: string, user: { id: string; email: string }, status: RsvpStatus) {
	await prisma.rsvp.create({ data: { eventId, userId: user.id, name: "Guest", email: user.email, status } });
}

const ids = (list: EventItem[]) => list.map((event) => event.id);

beforeAll(async () => {
	await resetDatabase(process.env.DATABASE_URL!);
});

describe("Hosting", () => {
	test("shows a personal draft and an invite-only event", async () => {
		const host = await makeUser();
		const draft = await makeEvent(host.id, "Draft", { draft: true });
		const secret = await makeEvent(host.id, "Secret", { visibility: "INVITE_ONLY" });
		const viewer = await me(host.id);

		const mine = await getMyEvents(viewer, NOW);
		expect(ids(mine.hosting).sort()).toEqual([draft, secret].sort());
		expect(mine.hosting.every((event) => event.canEdit)).toBe(true);
	});

	test("a co-host sees the event in their own Hosting, though it isn't in their profile collection", async () => {
		const host = await makeUser();
		const coHost = await makeUser();
		const event = await makeEvent(host.id, "Together");
		await addEventHost(await me(host.id), event, coHost.id);

		const viewer = await me(coHost.id);
		expect(ids((await getMyEvents(viewer, NOW)).hosting)).toEqual([event]);
		expect(await getEvents({ type: "USER", id: coHost.id }, viewer)).toEqual([]);
	});

	test("acting as a page shows that page's events and no guest lists", async () => {
		const owner = await makeUser();
		const page = await makePage(owner.id);
		const pageEvent = await makeEvent(owner.id, "Page night", { asPageId: page.id });
		const personal = await makeEvent(owner.id, "My night");
		const other = await makeUser();
		const theirs = await makeEvent(other.id, "Their night");
		await rsvp(theirs, owner, "GOING");
		await inviteToEvent(await me(other.id), await makeEvent(other.id, "Invite"), { userId: owner.id });

		const mine = await getMyEvents(pageViewer(owner.id, page.id), NOW);
		expect(ids(mine.hosting)).toEqual([pageEvent]);
		expect(ids(mine.hosting)).not.toContain(personal);
		expect(mine.going).toEqual([]);
		expect(mine.invited).toEqual([]);
	});
});

describe("Going and Invited", () => {
	test("Going holds Going, Maybe and Waitlist with the answer, not Can't make it", async () => {
		const host = await makeUser();
		const guest = await makeUser();
		const answers: RsvpStatus[] = ["GOING", "MAYBE", "WAITLIST", "CANT_MAKE_IT"];
		const events: string[] = [];
		for (const status of answers) {
			const event = await makeEvent(host.id, status);
			await rsvp(event, guest, status);
			events.push(event);
		}

		const { going, hosting } = await getMyEvents(await me(guest.id), NOW);
		expect(Object.fromEntries(going.map((event) => [event.id, event.viewerRsvp]))).toEqual({
			[events[0]]: "GOING",
			[events[1]]: "MAYBE",
			[events[2]]: "WAITLIST",
		});
		expect(hosting).toEqual([]);
	});

	test("an invite shows until it has any answer", async () => {
		const host = await makeUser();
		const guest = await makeUser();
		const event = await makeEvent(host.id, "Come along", { visibility: "INVITE_ONLY" });
		expect((await getMyEvents(await me(guest.id), NOW)).invited).toEqual([]);

		await inviteToEvent(await me(host.id), event, { userId: guest.id });
		expect(ids((await getMyEvents(await me(guest.id), NOW)).invited)).toEqual([event]);

		await rsvp(event, guest, "CANT_MAKE_IT");
		const after = await getMyEvents(await me(guest.id), NOW);
		expect(after.invited).toEqual([]);
		expect(after.going).toEqual([]);
	});

	test("an event you host is not also in Going", async () => {
		const host = await makeUser();
		const event = await makeEvent(host.id, "Mine");
		await rsvp(event, host, "GOING");

		const mine = await getMyEvents(await me(host.id), NOW);
		expect(ids(mine.hosting)).toEqual([event]);
		expect(mine.going).toEqual([]);
	});

	test("a Followers only event stays in Going after the guest stops following (§5.2: an RSVP opens it)", async () => {
		const host = await makeUser();
		const guest = await makeUser();
		const follow = await prisma.follow.create({ data: { followerId: guest.id, followingUserId: host.id } });
		const event = await makeEvent(host.id, "Followers", { visibility: "FOLLOWERS_ONLY" });
		await rsvp(event, guest, "GOING");
		expect(ids((await getMyEvents(await me(guest.id), NOW)).going)).toEqual([event]);

		await prisma.follow.delete({ where: { id: follow.id } });
		expect(ids((await getMyEvents(await me(guest.id), NOW)).going)).toEqual([event]);
	});
});

describe("time", () => {
	test("an ended event leaves every list, but an ended draft stays in Hosting", async () => {
		const host = await makeUser();
		const guest = await makeUser();
		const ended = await makeEvent(host.id, "Over", { start: PAST });
		const running = await makeEvent(host.id, "Long", { start: PAST, end: SOON });
		const staleDraft = await makeEvent(host.id, "Old draft", { draft: true, start: PAST });
		const invited = await makeEvent(host.id, "Over invite", { start: PAST });
		await rsvp(ended, guest, "GOING");
		await inviteToEvent(await me(host.id), invited, { userId: guest.id });

		expect(ids((await getMyEvents(await me(host.id), NOW)).hosting).sort()).toEqual([running, staleDraft].sort());
		const guestLists = await getMyEvents(await me(guest.id), NOW);
		expect(guestLists.going).toEqual([]);
		expect(guestLists.invited).toEqual([]);
	});
});
