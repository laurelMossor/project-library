/**
 * Route + query-layer tests for notifications. Mocks prisma + session and asserts the security
 * boundary: every read/write is scoped to the session user's recipientUserId and the requested
 * context. Also covers reliable RSVP create-detection.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/utils/server/prisma", () => {
	const tx = {
		rsvp: {
			create: vi.fn(),
			update: vi.fn(),
			findUnique: vi.fn(),
			findFirst: vi.fn(),
			findMany: vi.fn(),
			findUniqueOrThrow: vi.fn(),
		},
		rsvpGuest: {
			deleteMany: vi.fn(),
			createMany: vi.fn(),
		},
		event: { findUnique: vi.fn() },
		$executeRaw: vi.fn(),
	};
	return {
		prisma: {
			notification: { findMany: vi.fn(), groupBy: vi.fn(), updateMany: vi.fn() },
			user: { findMany: vi.fn() },
			page: { findMany: vi.fn() },
			post: { findMany: vi.fn() },
			event: { findMany: vi.fn() },
			rsvp: { findUnique: vi.fn(), groupBy: vi.fn(), findMany: vi.fn() },
			rsvpGuest: { count: vi.fn(), deleteMany: vi.fn(), createMany: vi.fn() },
			permission: { findMany: vi.fn(), findUnique: vi.fn() },
			follow: { findFirst: vi.fn() },
			$transaction: vi.fn(async (cb: (t: typeof tx) => unknown) => cb(tx)),
			__tx: tx,
		},
	};
});
vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));
vi.mock("next/headers", () => ({
	headers: vi.fn(async () => new Headers()),
	cookies: vi.fn(async () => ({ get: () => undefined, set: vi.fn(), delete: vi.fn() })),
}));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));

import { GET as listGET } from "@/app/api/notifications/route";
import { GET as countGET } from "@/app/api/notifications/unread-count/route";
import { markNotificationsReadAction } from "@/lib/actions/notification";
import { getNotificationsForUser } from "@/lib/utils/server/notification";
import { createOrUpdateRsvp } from "@/lib/utils/server/rsvp";
import { prisma } from "@/lib/utils/server/prisma";
import { getSessionContext } from "@/lib/utils/server/session";
import { makeViewer } from "../helpers/viewer";
import { whereVisibleTo } from "@/lib/utils/server/visibility";

const notif = vi.mocked(prisma.notification);
const rsvp = vi.mocked(prisma.rsvp);
const tx = (prisma as typeof prisma & { __tx: {
	rsvp: {
		create: ReturnType<typeof vi.fn>;
		update: ReturnType<typeof vi.fn>;
		findUnique: ReturnType<typeof vi.fn>;
		findFirst: ReturnType<typeof vi.fn>;
		findMany: ReturnType<typeof vi.fn>;
		findUniqueOrThrow: ReturnType<typeof vi.fn>;
	};
	rsvpGuest: { deleteMany: ReturnType<typeof vi.fn>; createMany: ReturnType<typeof vi.fn> };
	event: { findUnique: ReturnType<typeof vi.fn> };
	$executeRaw: ReturnType<typeof vi.fn>;
} }).__tx;

function asUser(userId: string | null) {
	vi.mocked(getSessionContext).mockResolvedValue(userId ? { userId, activePageId: null } : (null as never));
}

beforeEach(() => {
	vi.clearAllMocks();
	notif.findMany.mockResolvedValue([] as never);
	notif.groupBy.mockResolvedValue([] as never);
	notif.updateMany.mockResolvedValue({ count: 0 } as never);
	// getViewerContext → no managed pages; follow edges → none, unless a test overrides.
	vi.mocked(prisma.permission.findMany).mockResolvedValue([] as never);
	vi.mocked(prisma.permission.findUnique).mockResolvedValue(null as never);
	vi.mocked(prisma.follow.findFirst).mockResolvedValue(null as never);
	vi.mocked(prisma.event.findMany).mockResolvedValue([] as never);
	tx.rsvp.findMany.mockResolvedValue([]);
	tx.event.findUnique.mockResolvedValue({
		status: "PUBLISHED",
		capacity: null,
		cancelledAt: null,
		eventDateTime: new Date("2099-01-01T18:00:00Z"),
		eventEndDateTime: null,
	});
});

describe("notification routes — auth + scoping", () => {
	test("unread-count 401 when anonymous", async () => {
		asUser(null);
		expect((await countGET()).status).toBe(401);
	});

	test("list is scoped to the session user; personal context → contextPageId null", async () => {
		asUser("me");
		await listGET(new Request("http://x/api/notifications?context=personal"));
		expect(notif.findMany).toHaveBeenCalledWith(
			expect.objectContaining({ where: { recipientUserId: "me", contextPageId: null } }),
		);
	});

	test("list with a page context scopes to that page", async () => {
		asUser("me");
		await listGET(new Request("http://x/api/notifications?context=pageY"));
		expect(notif.findMany).toHaveBeenCalledWith(
			expect.objectContaining({ where: { recipientUserId: "me", contextPageId: "pageY" } }),
		);
	});

	test("mark-read only touches the caller's own unread rows for the given context", async () => {
		asUser("me");
		expect(await markNotificationsReadAction({ context: "pageY" })).toEqual({ ok: true, data: undefined });
		expect(notif.updateMany).toHaveBeenCalledWith({
			where: { recipientUserId: "me", contextPageId: "pageY", readAt: null },
			data: { readAt: expect.any(Date) },
		});
	});

	test("mark-read unauthorized when anonymous", async () => {
		asUser(null);
		expect(await markNotificationsReadAction({})).toMatchObject({ ok: false, error: "unauthorized" });
		expect(notif.updateMany).not.toHaveBeenCalled();
	});
});

describe("getNotificationsForUser — object-title visibility gate", () => {
	test("drops the title of an object the recipient can't view; passes a viewable one", async () => {
		const viewer = makeViewer({ userId: "me" });
		const row = (id: string, objectId: string) => ({
			id, createdAt: new Date(), readAt: null, type: "COMMENT",
			actorUserId: null, actorPageId: null, actorName: "x", objectType: "POST", objectId,
		});
		notif.findMany.mockResolvedValue([row("n1", "mine"), row("n2", "secret")] as never);
		// The query drops what this viewer can't open. The mock returns only what that where keeps.
		vi.mocked(prisma.post.findMany).mockResolvedValue([
			{ id: "mine", pageId: null, title: "My Post" },
		] as never);

		const items = await getNotificationsForUser("me", "personal", viewer);
		expect(vi.mocked(prisma.post.findMany).mock.calls[0][0]?.where).toEqual(
			whereVisibleTo(viewer, { id: { in: ["mine", "secret"] } }),
		);
		const byId = Object.fromEntries(items.map((i) => [i.id, i.objectTitle]));
		expect(byId.n1).toBe("My Post");
		expect(byId.n2).toBeNull();
	});

	test("a page bell's titles are read as that page, not the person the session is on", async () => {
		asUser("me"); // the session is on the personal profile
		vi.mocked(prisma.permission.findUnique).mockResolvedValue({ role: "ADMIN" } as never); // me can act as pageY
		notif.findMany.mockResolvedValue([{
			id: "n1", createdAt: new Date(), readAt: null, type: "COMMENT",
			actorUserId: null, actorPageId: null, actorName: "x", objectType: "POST", objectId: "secret",
		}] as never);
		// The person follows the author; the page does not. The where is what decides, so the mock
		// returns the row only for the personal viewer's clause.
		vi.mocked(prisma.post.findMany).mockImplementation((async (args: { where?: unknown }) => {
			const personal = whereVisibleTo(makeViewer({ userId: "me" }), { id: { in: ["secret"] } });
			return JSON.stringify(args.where) === JSON.stringify(personal)
				? [{ id: "secret", pageId: null, title: "Secret" }]
				: [];
		}) as never);

		const titleIn = async (context: string) => {
			const body = await (await listGET(new Request(`http://x/api/notifications?context=${context}`))).json();
			return body.items[0].objectTitle;
		};
		expect(await titleIn("pageY")).toBeNull();
		expect(await titleIn("personal")).toBe("Secret");
	});
});

describe("createOrUpdateRsvp create-detection", () => {
	beforeEach(() => {
		tx.event.findUnique.mockResolvedValue({
			status: "PUBLISHED",
			capacity: null,
			cancelledAt: null,
			eventDateTime: new Date("2099-01-01T18:00:00Z"),
			eventEndDateTime: null,
		} as never);
	});

	test("returns created=true for a brand-new RSVP", async () => {
		tx.rsvp.findUnique.mockResolvedValue(null as never);
		tx.rsvp.findFirst.mockResolvedValue(null as never);
		tx.rsvp.create.mockResolvedValue({ id: "r1" } as never);
		tx.rsvp.findUniqueOrThrow.mockResolvedValue({ id: "r1", guests: [], user: null, userId: null } as never);
		const { created, statusChanged } = await createOrUpdateRsvp("ev1", { name: "A", email: "A@x.com", status: "GOING" });
		expect(created).toBe(true);
		expect(statusChanged).toBe(true);
		expect(tx.rsvp.create).toHaveBeenCalled();
		expect(tx.rsvp.update).not.toHaveBeenCalled();
	});

	test("returns created=false when the RSVP already exists", async () => {
		tx.rsvp.findUnique.mockResolvedValue({ id: "r1", userId: null, email: "a@x.com", status: "GOING" } as never);
		tx.rsvp.findFirst.mockResolvedValue(null as never);
		tx.rsvp.update.mockResolvedValue({ id: "r1" } as never);
		tx.rsvp.findUniqueOrThrow.mockResolvedValue({ id: "r1", guests: [], user: null, userId: null } as never);
		const { created } = await createOrUpdateRsvp("ev1", { name: "A", email: "A@x.com", status: "MAYBE" });
		expect(created).toBe(false);
		expect(tx.rsvp.update).toHaveBeenCalled();
		expect(tx.rsvp.create).not.toHaveBeenCalled();
	});
});
