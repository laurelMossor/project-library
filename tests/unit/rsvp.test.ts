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
			rsvp: { findUnique: vi.fn() },
			$transaction: vi.fn(async (cb: (t: typeof tx) => unknown) => cb(tx)),
			__tx: tx,
		},
	};
});

// rsvp.ts also imports the visibility gate, which reaches next-auth through the session util.
vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("next/headers", () => ({
	cookies: vi.fn(async () => ({ get: () => undefined, set: vi.fn(), delete: vi.fn() })),
	headers: vi.fn(async () => new Headers()),
}));

import { createOrUpdateRsvp } from "@/lib/utils/server/rsvp";
import { validateRsvpGuests } from "@/lib/validations";
import { prisma } from "@/lib/utils/server/prisma";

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

beforeEach(() => {
	vi.clearAllMocks();
	tx.rsvp.findFirst.mockResolvedValue(null);
	tx.rsvp.findUnique.mockResolvedValue(null);
	tx.rsvp.findMany.mockResolvedValue([]);
	tx.event.findUnique.mockResolvedValue({
		capacity: null,
		cancelledAt: null,
		status: "PUBLISHED",
		eventDateTime: new Date("2099-01-01T18:00:00Z"),
		eventEndDateTime: null,
	});
});

describe("validateRsvpGuests", () => {
	test("allows zero or one plus-one", () => {
		expect(validateRsvpGuests(undefined).valid).toBe(true);
		expect(validateRsvpGuests([]).valid).toBe(true);
		expect(validateRsvpGuests([{}]).valid).toBe(true);
		expect(validateRsvpGuests([{ name: "Pat" }]).valid).toBe(true);
	});

	test("rejects more than one plus-one", () => {
		const result = validateRsvpGuests([{ name: "A" }, { name: "B" }]);
		expect(result.valid).toBe(false);
		expect(result.error).toMatch(/one plus-one/i);
	});
});

describe("createOrUpdateRsvp guests + userId", () => {
	test("persists a single plus-one on create without flipping created", async () => {
		tx.rsvp.create.mockResolvedValue({ id: "r1" } as never);
		tx.rsvp.findUniqueOrThrow.mockResolvedValue({
			id: "r1",
			userId: null,
			guests: [{ id: "g1", name: "Pat" }],
			user: null,
		} as never);

		const { created, statusChanged, rsvp: row } = await createOrUpdateRsvp(
			"ev1",
			{ name: "Alex", email: "alex@x.com", status: "GOING", guests: [{ name: "Pat" }] },
		);

		expect(created).toBe(true);
		expect(statusChanged).toBe(true);
		expect(tx.$executeRaw).toHaveBeenCalled();
		expect(tx.rsvpGuest.deleteMany).toHaveBeenCalledWith({ where: { rsvpId: "r1" } });
		expect(tx.rsvpGuest.createMany).toHaveBeenCalledWith({
			data: [{ rsvpId: "r1", name: "Pat" }],
		});
		expect(row.guests).toHaveLength(1);
	});

	test("replaces plus-one on edit without re-creating the RSVP", async () => {
		tx.rsvp.findUnique.mockResolvedValue({ id: "r1", userId: "u1", email: "alex@x.com", status: "GOING" } as never);
		tx.rsvp.update.mockResolvedValue({ id: "r1" } as never);
		tx.rsvp.findUniqueOrThrow.mockResolvedValue({
			id: "r1",
			userId: "u1",
			guests: [{ id: "g2", name: "Sam" }],
			user: null,
		} as never);

		const { created, statusChanged } = await createOrUpdateRsvp(
			"ev1",
			{ name: "Alex", email: "alex@x.com", status: "GOING", guests: [{ name: "Sam" }] },
			{ userId: "u1" },
		);

		expect(created).toBe(false);
		expect(statusChanged).toBe(false);
		expect(tx.rsvp.update).toHaveBeenCalledWith(
			expect.objectContaining({ data: expect.objectContaining({ userId: "u1" }) }),
		);
		expect(tx.rsvpGuest.createMany).toHaveBeenCalledWith({
			data: [{ rsvpId: "r1", name: "Sam" }],
		});
	});

	test("records userId on authenticated create path", async () => {
		tx.rsvp.create.mockResolvedValue({ id: "r2" } as never);
		tx.rsvp.findUniqueOrThrow.mockResolvedValue({
			id: "r2",
			userId: "member1",
			guests: [],
			user: { id: "member1", handle: "alex", displayName: "Alex", avatarImageId: null },
		} as never);

		const { rsvp: row } = await createOrUpdateRsvp(
			"ev1",
			{ name: "Alex", email: "alex@x.com", status: "GOING" },
			{ userId: "member1" },
		);

		expect(tx.rsvp.create).toHaveBeenCalledWith(
			expect.objectContaining({
				data: expect.objectContaining({ userId: "member1" }),
			}),
		);
		expect(row.userId).toBe("member1");
	});

	test("anonymous path keeps userId null", async () => {
		tx.rsvp.create.mockResolvedValue({ id: "r3" } as never);
		tx.rsvp.findUniqueOrThrow.mockResolvedValue({
			id: "r3",
			userId: null,
			guests: [],
			user: null,
		} as never);

		await createOrUpdateRsvp("ev1", { name: "Guest", email: "guest@x.com", status: "MAYBE" });

		expect(tx.rsvp.create).toHaveBeenCalledWith(
			expect.objectContaining({
				data: expect.objectContaining({ userId: null }),
			}),
		);
		expect(tx.rsvpGuest.createMany).not.toHaveBeenCalled();
	});

	test("drops plus-one when status is not GOING", async () => {
		tx.rsvp.findUnique.mockResolvedValue({ id: "r4", userId: null, email: "alex@x.com", status: "GOING" } as never);
		tx.rsvp.update.mockResolvedValue({ id: "r4" } as never);
		tx.rsvp.findUniqueOrThrow.mockResolvedValue({
			id: "r4",
			userId: null,
			guests: [],
			user: null,
		} as never);

		const { statusChanged } = await createOrUpdateRsvp(
			"ev1",
			{ name: "Alex", email: "alex@x.com", status: "MAYBE", guests: [{ name: "Pat" }] },
		);

		expect(statusChanged).toBe(true);
		expect(tx.rsvpGuest.deleteMany).toHaveBeenCalledWith({ where: { rsvpId: "r4" } });
		expect(tx.rsvpGuest.createMany).not.toHaveBeenCalled();
	});

	test("preserves unnamed plus-one on edit", async () => {
		tx.rsvp.findUnique.mockResolvedValue({ id: "r5", userId: null, email: "alex@x.com", status: "GOING" } as never);
		tx.rsvp.update.mockResolvedValue({ id: "r5" } as never);
		tx.rsvp.findUniqueOrThrow.mockResolvedValue({
			id: "r5",
			userId: null,
			guests: [{ id: "g1", name: null }],
			user: null,
		} as never);

		await createOrUpdateRsvp(
			"ev1",
			{ name: "Alex", email: "alex@x.com", status: "GOING", guests: [{ name: undefined }] },
		);

		expect(tx.rsvpGuest.createMany).toHaveBeenCalledWith({
			data: [{ rsvpId: "r5", name: null }],
		});
	});

	test("a recognized anonymous visitor updates their own row, not the typed email", async () => {
		tx.rsvp.findFirst.mockResolvedValue({
			id: "r-mine",
			userId: null,
			email: "ana@x.com",
			status: "MAYBE",
		} as never);
		tx.rsvp.update.mockResolvedValue({ id: "r-mine" } as never);
		tx.rsvp.findUniqueOrThrow.mockResolvedValue({
			id: "r-mine",
			userId: null,
			email: "ana@x.com",
			guests: [],
			user: null,
		} as never);

		await createOrUpdateRsvp(
			"ev1",
			{ name: "Ana", email: "other@x.com", status: "GOING" },
			{ recognizedRsvpId: "r-mine" },
		);

		expect(tx.rsvp.findFirst).toHaveBeenCalledWith({
			where: { id: "r-mine", eventId: "ev1", userId: null },
		});
		expect(tx.rsvp.findUnique).not.toHaveBeenCalled();
		expect(tx.rsvp.update).toHaveBeenCalledWith(
			expect.objectContaining({ where: { id: "r-mine" } }),
		);
	});

	test("refuses an anonymous write to a member-owned RSVP", async () => {
		tx.rsvp.findUnique.mockResolvedValue({
			id: "r1",
			userId: "member1",
			email: "alex@x.com",
			status: "GOING",
		} as never);

		await expect(
			createOrUpdateRsvp("ev1", { name: "Attacker", email: "alex@x.com", status: "CANT_MAKE_IT" }),
		).rejects.toMatchObject({ code: "forbidden" });
		expect(tx.rsvp.update).not.toHaveBeenCalled();
	});
});

describe("createOrUpdateRsvp waitlist", () => {
	test("a Going request that does not fit is waitlisted", async () => {
		tx.event.findUnique.mockResolvedValue({
			capacity: 1,
			cancelledAt: null,
			status: "PUBLISHED",
			eventDateTime: new Date("2099-01-01T18:00:00Z"),
			eventEndDateTime: null,
		});
		tx.rsvp.findMany.mockResolvedValue([{ _count: { guests: 0 } }] as never);
		tx.rsvp.create.mockResolvedValue({ id: "r-wait" } as never);
		tx.rsvp.findUniqueOrThrow.mockResolvedValue({
			id: "r-wait",
			status: "WAITLIST",
			guests: [],
			user: null,
		} as never);

		await createOrUpdateRsvp("ev1", { name: "Bea", email: "bea@x.com", status: "GOING" });

		expect(tx.rsvp.create).toHaveBeenCalledWith(
			expect.objectContaining({ data: expect.objectContaining({ status: "WAITLIST" }) }),
		);
	});

	test("a waitlisted party asking Going again keeps statusChangedAt", async () => {
		const placedAt = new Date("2026-01-01T00:00:00Z");
		tx.event.findUnique.mockResolvedValue({
			capacity: 1,
			cancelledAt: null,
			status: "PUBLISHED",
			eventDateTime: new Date("2099-01-01T18:00:00Z"),
			eventEndDateTime: null,
		});
		tx.rsvp.findMany.mockResolvedValue([{ _count: { guests: 0 } }] as never);
		tx.rsvp.findUnique.mockResolvedValue({
			id: "r-wait",
			userId: null,
			email: "bea@x.com",
			status: "WAITLIST",
			statusChangedAt: placedAt,
		} as never);
		tx.rsvp.update.mockResolvedValue({ id: "r-wait" } as never);
		tx.rsvp.findUniqueOrThrow.mockResolvedValue({
			id: "r-wait",
			status: "WAITLIST",
			guests: [],
			user: null,
		} as never);

		await createOrUpdateRsvp("ev1", { name: "Bea", email: "bea@x.com", status: "GOING" });

		expect(tx.rsvp.update).toHaveBeenCalledWith(
			expect.objectContaining({
				data: expect.not.objectContaining({ statusChangedAt: expect.any(Date) }),
			}),
		);
		expect(tx.rsvp.update.mock.calls[0][0].data.status).toBe("WAITLIST");
	});

	test("a plus-one on a Going RSVP with no room is refused", async () => {
		tx.event.findUnique.mockResolvedValue({
			capacity: 1,
			cancelledAt: null,
			status: "PUBLISHED",
			eventDateTime: new Date("2099-01-01T18:00:00Z"),
			eventEndDateTime: null,
		});
		tx.rsvp.findMany.mockResolvedValue([] as never);
		tx.rsvp.findUnique.mockResolvedValue({
			id: "r1",
			userId: null,
			email: "ana@x.com",
			status: "GOING",
		} as never);

		await expect(
			createOrUpdateRsvp("ev1", { name: "Ana", email: "ana@x.com", status: "GOING", guests: [{ name: "Pat" }] }),
		).rejects.toThrow(/plus-one/);
		expect(tx.rsvp.update).not.toHaveBeenCalled();
	});

	test("a client WAITLIST is treated as a Going request", async () => {
		tx.rsvp.create.mockResolvedValue({ id: "r1" } as never);
		tx.rsvp.findUniqueOrThrow.mockResolvedValue({
			id: "r1",
			status: "GOING",
			guests: [],
			user: null,
		} as never);

		await createOrUpdateRsvp("ev1", { name: "Ana", email: "ana@x.com", status: "WAITLIST" });

		expect(tx.rsvp.create).toHaveBeenCalledWith(
			expect.objectContaining({ data: expect.objectContaining({ status: "GOING" }) }),
		);
	});

	test("a cancelled event is refused inside the lock", async () => {
		tx.event.findUnique.mockResolvedValue({
			capacity: null,
			cancelledAt: new Date(),
			status: "PUBLISHED",
			eventDateTime: new Date("2099-01-01T18:00:00Z"),
			eventEndDateTime: null,
		});
		await expect(
			createOrUpdateRsvp("ev1", { name: "Ana", email: "ana@x.com", status: "GOING" }),
		).rejects.toThrow(/cancelled/);
		expect(tx.rsvp.create).not.toHaveBeenCalled();
	});
});
