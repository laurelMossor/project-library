import "./env";
import { test, expect, type Page } from "@playwright/test";
import { ContentVisibility, PermissionRole, ResourceType } from "@prisma/client";
import { prisma } from "../src/lib/utils/server/prisma";
import { STORAGE_STATE, USERS } from "./helpers/auth";
import { CONTENT, startDraft } from "./helpers/content";
import { EVENT_DETAIL, EVENT_RSVP_WITH_TOKEN } from "../src/lib/const/routes";
import { signRsvpToken } from "../src/lib/utils/server/signed-token";

/**
 * Events-release journeys the plan named: end time, manage link, update
 * notices, co-host cancel/delete, last-host leave, waitlist promotion.
 */
test.use({ storageState: STORAGE_STATE.alice });

const stamp = Date.now();
const TITLE_PREFIX = `PW Events ${stamp}`;
const WHEN = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
let n = 0;

async function aliceUser() {
	return prisma.user.findUniqueOrThrow({ where: { email: USERS.alice.email }, select: { id: true, displayName: true } });
}

async function samUser() {
	return prisma.user.findUniqueOrThrow({ where: { email: USERS.sam.email }, select: { id: true } });
}

async function seedEvent(extra: { capacity?: number; end?: boolean } = {}) {
	n += 1;
	const alice = await aliceUser();
	const event = await prisma.event.create({
		data: {
			userId: alice.id,
			title: `${TITLE_PREFIX} ${n}`,
			content: "Come through.",
			eventDateTime: WHEN,
			eventEndDateTime: extra.end ? new Date(WHEN.getTime() + 2 * 60 * 60 * 1000) : null,
			eventTimezone: "America/Los_Angeles",
			location: "The hall",
			status: "PUBLISHED",
			contentVisibility: ContentVisibility.LISTED,
			capacity: extra.capacity ?? null,
		},
	});
	await prisma.permission.create({
		data: {
			userId: alice.id,
			resourceId: event.id,
			resourceType: ResourceType.EVENT,
			role: PermissionRole.HOST,
		},
	});
	return event;
}

async function cleanupEvents() {
	const events = await prisma.event.findMany({
		where: { title: { startsWith: TITLE_PREFIX } },
		select: { id: true },
	});
	const ids = events.map((e) => e.id);
	if (ids.length === 0) return;
	const notes = await prisma.notification.findMany({
		where: { objectId: { in: ids } },
		select: { id: true },
	});
	await prisma.emailOutbox.deleteMany({ where: { sourceId: { in: notes.map((row) => row.id) } } });
	await prisma.notification.deleteMany({ where: { objectId: { in: ids } } });
	await prisma.permission.deleteMany({ where: { resourceType: ResourceType.EVENT, resourceId: { in: ids } } });
	await prisma.event.deleteMany({ where: { id: { in: ids } } });
}

test.afterAll(async () => {
	await cleanupEvents();
});

async function addEndAndPublish(page: Page) {
	const cfg = CONTENT.event;
	await startDraft(page, "event");
	await page.getByRole("button", { name: cfg.title.label }).first().click();
	await page.getByPlaceholder(cfg.title.placeholder).fill(`${TITLE_PREFIX} range`);
	await page.keyboard.press("Escape");
	await page.getByRole("button", { name: cfg.body.label }).first().click();
	await page.getByPlaceholder(cfg.body.placeholder).fill("This event was created by an automated test.");
	await page.keyboard.press("Escape");

	await page.getByRole("button", { name: /·/ }).first().click();
	await page.getByRole("button", { name: "Add end time" }).click();
	await page.getByRole("button", { name: "Save", exact: true }).click();
	await expect(page.getByText(/unsaved change/)).not.toBeVisible({ timeout: 10_000 });
	await page.getByRole("button", { name: "Publish" }).click();
	// A published event offers Edit; the Live pill is gone.
	await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible({ timeout: 10_000 });
	await page.keyboard.press("Escape");
}

/** Host add and remove show only in edit mode. */
async function startEditing(page: Page) {
	await page.getByRole("button", { name: "Edit", exact: true }).click();
}

test("the end-time range shows", async ({ page }) => {
	await addEndAndPublish(page);
	await expect(page.getByText(/·.+[–-].+/)).toBeVisible();
	await page.getByRole("button", { name: "Delete Event" }).click();
	await page.getByRole("button", { name: "Delete" }).click();
	await page.waitForURL(CONTENT.event.collectionUrl, { timeout: 10_000 });
});

test("an anonymous RSVP is recognized after the manage link", async ({ browser }) => {
	const event = await seedEvent();
	const rsvp = await prisma.rsvp.create({
		data: {
			eventId: event.id,
			name: "Ana",
			email: `pw-ana-${stamp}@example.com`,
			status: "GOING",
		},
	});
	const token = signRsvpToken(event.id, rsvp.id);
	const anon = await browser.newContext({ storageState: { cookies: [], origins: [] } });
	try {
		const page = await anon.newPage();
		await page.goto(EVENT_RSVP_WITH_TOKEN(event.id, token));
		await page.waitForURL(new RegExp(`${EVENT_DETAIL(event.id)}$`));
		await expect(page.getByText("You're on the list as Ana")).toBeVisible({ timeout: 10_000 });
	} finally {
		await anon.close();
	}
});

test("the host posts an update: sam gets a bell row and an EmailOutbox row", async ({ page, browser }) => {
	const event = await seedEvent();
	const sam = await samUser();
	await prisma.rsvp.create({
		data: {
			eventId: event.id,
			userId: sam.id,
			name: "Sam",
			email: USERS.sam.email,
			status: "GOING",
		},
	});
	await prisma.rsvp.create({
		data: {
			eventId: event.id,
			name: "Ana",
			email: `pw-update-${stamp}@example.com`,
			status: "GOING",
		},
	});

	await page.goto(EVENT_DETAIL(event.id));
	await page.getByRole("button", { name: "+ Add update" }).click();
	await page.getByPlaceholder("What's new?").fill("Bring a dish.");
	await page.getByRole("button", { name: "Post update" }).click();
	await expect(page.getByPlaceholder("What's new?")).toHaveCount(0, { timeout: 10_000 });
	await expect(page.getByText("Bring a dish.")).toBeVisible();

	const outbox = await prisma.emailOutbox.findFirst({
		where: { recipientUserId: sam.id, category: "EVENTS" },
	});
	expect(outbox).not.toBeNull();

	const samCtx = await browser.newContext({ storageState: STORAGE_STATE.sam });
	try {
		const samPage = await samCtx.newPage();
		await samPage.goto(EVENT_DETAIL(event.id));
		await samPage.getByRole("button", { name: "Notifications" }).click();
		await expect(samPage.getByRole("menuitem").filter({ hasText: /posted an update/i })).toBeVisible({
			timeout: 10_000,
		});
	} finally {
		await samCtx.close();
	}
});

test("a co-host posts an update", async ({ browser }) => {
	const event = await seedEvent();
	const sam = await samUser();
	await prisma.permission.create({
		data: { userId: sam.id, resourceId: event.id, resourceType: ResourceType.EVENT, role: PermissionRole.HOST },
	});

	const samCtx = await browser.newContext({ storageState: STORAGE_STATE.sam });
	try {
		const samPage = await samCtx.newPage();
		await samPage.goto(EVENT_DETAIL(event.id));
		await samPage.getByRole("button", { name: "+ Add update" }).click();
		await samPage.getByPlaceholder("What's new?").fill("Parking is out back.");
		await samPage.getByRole("button", { name: "Post update" }).click();
		await expect(samPage.getByPlaceholder("What's new?")).toHaveCount(0, { timeout: 10_000 });
		await expect(samPage.getByText("Parking is out back.")).toBeVisible();
		// The update is the co-host's own: authored by sam, placed with the event.
		const update = await prisma.post.findFirst({ where: { eventId: event.id, userId: sam.id, content: "Parking is out back." } });
		expect(update).not.toBeNull();
	} finally {
		await samCtx.close();
	}
});

test("Alice can't remove herself as the only host", async ({ page }) => {
	const event = await seedEvent();
	await page.goto(EVENT_DETAIL(event.id));
	await startEditing(page);
	await page.getByRole("button", { name: "Remove me as a host" }).click();
	await expect(page.getByText(/last host/i)).toBeVisible({ timeout: 10_000 });
	const remaining = await prisma.permission.count({
		where: { resourceId: event.id, resourceType: ResourceType.EVENT, role: PermissionRole.HOST },
	});
	expect(remaining).toBe(1);
});

test("Alice removes herself and the event passes to sam", async ({ page, browser }) => {
	const event = await seedEvent();
	const sam = await samUser();
	await prisma.permission.create({
		data: {
			userId: sam.id,
			resourceId: event.id,
			resourceType: ResourceType.EVENT,
			role: PermissionRole.HOST,
		},
	});

	await page.goto(EVENT_DETAIL(event.id));
	await startEditing(page);
	await page.getByRole("button", { name: "Remove me as a host" }).click();
	await expect(page.getByRole("button", { name: "Remove me as a host" })).toHaveCount(0, { timeout: 10_000 });
	await expect(page.getByText(/last host/i)).toHaveCount(0);

	const moved = await prisma.event.findUniqueOrThrow({
		where: { id: event.id },
		select: { userId: true },
	});
	expect(moved.userId).toBe(sam.id);

	const samCtx = await browser.newContext({ storageState: STORAGE_STATE.sam });
	try {
		const samPage = await samCtx.newPage();
		await samPage.goto(EVENT_DETAIL(event.id));
		await startEditing(samPage);
		await expect(samPage.getByRole("button", { name: "Remove me as a host" })).toBeVisible();
	} finally {
		await samCtx.close();
	}
});

test("Sam can remove Alice as the posted-as host", async ({ page, browser }) => {
	const event = await seedEvent();
	await page.goto(EVENT_DETAIL(event.id));
	await startEditing(page);
	await page.getByRole("button", { name: "+ Add a host" }).click();
	await page.getByPlaceholder("Search by name or handle...").fill("sam.example");
	await page.getByRole("option", { name: /sam\.example/i }).click();
	await expect(page.getByText("Sam Example")).toBeVisible({ timeout: 10_000 });

	const samCtx = await browser.newContext({ storageState: STORAGE_STATE.sam });
	try {
		const samPage = await samCtx.newPage();
		await samPage.goto(EVENT_DETAIL(event.id));
		await startEditing(samPage);
		await samPage.getByRole("button", { name: "Remove", exact: true }).click();
		await expect(samPage.getByRole("button", { name: "Remove", exact: true })).toHaveCount(0, { timeout: 10_000 });
		await expect(samPage.getByText(/last host/i)).toHaveCount(0);
		await expect(samPage.getByRole("button", { name: "Remove me as a host" })).toBeVisible();
		const moved = await prisma.event.findUniqueOrThrow({
			where: { id: event.id },
			select: { userId: true },
		});
		expect(moved.userId).toBe((await samUser()).id);
	} finally {
		await samCtx.close();
	}
});

test("Alice adds sam as host; sam cancels and Delete returns", async ({ page, browser }) => {
	const event = await seedEvent();
	await page.goto(EVENT_DETAIL(event.id));
	await startEditing(page);
	await page.getByRole("button", { name: "+ Add a host" }).click();
	await page.getByPlaceholder("Search by name or handle...").fill("sam.example");
	await page.getByRole("option", { name: /sam\.example/i }).click();
	await expect(page.getByText("Sam Example")).toBeVisible({ timeout: 10_000 });

	const samCtx = await browser.newContext({ storageState: STORAGE_STATE.sam });
	try {
		const samPage = await samCtx.newPage();
		await samPage.goto(EVENT_DETAIL(event.id));
		await samPage.getByRole("button", { name: "Cancel event" }).click();
		await samPage.getByRole("dialog").getByRole("button", { name: "Cancel event" }).click();
		await expect(samPage.getByText("This event was cancelled.")).toBeVisible({ timeout: 10_000 });
		await expect(samPage.getByRole("button", { name: "Delete Event" })).toBeVisible();
	} finally {
		await samCtx.close();
	}
});

test("waitlist promotion", async ({ browser }) => {
	const event = await seedEvent({ capacity: 1 });
	const anon = await browser.newContext({ storageState: { cookies: [], origins: [] } });
	try {
		const anonPage = await anon.newPage();
		await anonPage.goto(EVENT_DETAIL(event.id));
		await anonPage.getByLabel("Name").fill("Ana");
		await anonPage.getByLabel("Email").fill(`pw-wait-${stamp}@example.com`);
		await anonPage.getByRole("button", { name: "Going", exact: true }).click();
		await anonPage.getByRole("button", { name: "Submit RSVP" }).click();
		await expect(anonPage.getByText("You're on the list as Ana")).toBeVisible({ timeout: 10_000 });

		const samCtx = await browser.newContext({ storageState: STORAGE_STATE.sam });
		try {
			const samPage = await samCtx.newPage();
			await samPage.goto(EVENT_DETAIL(event.id));
			await samPage.getByRole("button", { name: "Join waitlist" }).click();
			await samPage.getByRole("button", { name: "Submit RSVP" }).click();
			await expect(samPage.getByText(/waitlist/i)).toBeVisible({ timeout: 10_000 });

			await anonPage.getByRole("button", { name: "Remove my RSVP" }).click();
			// A guest's removal deletes the RSVP: the form comes back blank.
			await expect(anonPage.getByLabel("Name")).toHaveValue("", { timeout: 10_000 });

			await samPage.reload();
			await expect(samPage.getByText("You're on the list!")).toBeVisible({ timeout: 10_000 });
			await expect(samPage.getByText("Response: Going")).toBeVisible();
		} finally {
			await samCtx.close();
		}
	} finally {
		await anon.close();
	}
});
