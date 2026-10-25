/**
 * Unit tests for the email flush (email-flush.ts). Mocks the collaborators (prisma, the preference
 * resolver, the notification hydrator, the sender) and exercises the flush's orchestration:
 * read-suppression, preference suppression, coalescing into one email, and the empty case.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({ decider: (_item: unknown) => true as boolean }));

vi.mock("@/lib/utils/server/prisma", () => ({
	prisma: {
		emailOutbox: { updateMany: vi.fn(), findMany: vi.fn() },
		notification: { findMany: vi.fn() },
		message: { findMany: vi.fn() },
		conversationParticipant: { findMany: vi.fn() },
		user: { findMany: vi.fn() },
		page: { findMany: vi.fn() },
		permission: { findMany: vi.fn(), findUnique: vi.fn(async () => null) },
	},
}));
vi.mock("@/lib/utils/server/notification-preferences", () => {
	const prefDecisionKey = (id: any, cat: any) =>
		`${id.contextPageId ? "p:" + id.contextPageId : "u:" + id.recipientUserId}|${cat}`;
	return {
		prefDecisionKey,
		resolveEmailPrefs: async (items: any[]) => {
			const m = new Map<string, boolean>();
			for (const it of items) m.set(prefDecisionKey(it, it.category), h.decider(it));
			return m;
		},
	};
});
vi.mock("@/lib/utils/server/notification", () => ({
	// Return one hydrated item per input row, carrying a `text` the mocked copy fn will echo.
	hydrateNotificationRows: async (rows: any[]) => rows.map((r) => ({ href: `/p/${r.id}`, text: `notif ${r.id}` })),
}));
vi.mock("@/lib/components/notifications/notification-copy", () => ({ notificationMessage: (i: any) => i.text }));
vi.mock("@/lib/utils/server/email/emails", () => ({ sendNotificationEmail: vi.fn() }));
vi.mock("@/lib/utils/server/unsubscribe-token", () => ({ signUnsubscribeToken: () => "tok" }));
vi.mock("@/lib/utils/server/url", () => ({ absoluteUrl: (p: string) => `https://t${p}` }));
vi.mock("@/lib/utils/server/log", () => ({ logAction: vi.fn() }));
vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));

import { flushEmailOutbox } from "@/lib/utils/server/email-flush";
import { prisma } from "@/lib/utils/server/prisma";
import { sendNotificationEmail } from "@/lib/utils/server/email/emails";

const outboxFindMany = vi.mocked(prisma.emailOutbox.findMany);
const outboxUpdateMany = vi.mocked(prisma.emailOutbox.updateMany);
const notifFindMany = vi.mocked(prisma.notification.findMany);
const send = vi.mocked(sendNotificationEmail);

function outboxRow(over: Partial<any> = {}): any {
	// createdAt defaults to "now" so a row is fresh (not dead-letter-aged) unless a test overrides it.
	return { id: "o1", recipientUserId: "alice", contextPageId: null, category: "COMMENTS", sourceType: "NOTIFICATION", sourceId: "n1", claimedAt: null, sentAt: null, createdAt: new Date(), ...over };
}
function alice() {
	return { id: "alice", email: "alice@test.dev", handle: "alice", firstName: "Al", lastName: "Ice", displayName: null, avatarImageId: null, avatarImage: null };
}
/** The outcomes passed to every emailOutbox.updateMany stamp call. */
function stampedOutcomes(): string[] {
	return outboxUpdateMany.mock.calls.map((c) => (c[0] as any)?.data?.outcome).filter(Boolean);
}

beforeEach(() => {
	vi.clearAllMocks();
	h.decider = () => true;
	outboxUpdateMany.mockResolvedValue({ count: 0 } as never);
	outboxFindMany.mockResolvedValue([] as never);
	notifFindMany.mockResolvedValue([] as never);
	vi.mocked(prisma.message.findMany).mockResolvedValue([] as never);
	vi.mocked(prisma.conversationParticipant.findMany).mockResolvedValue([] as never);
	vi.mocked(prisma.user.findMany).mockResolvedValue([alice()] as never);
	vi.mocked(prisma.page.findMany).mockResolvedValue([] as never);
	vi.mocked(prisma.permission.findMany).mockResolvedValue([] as never);
	send.mockResolvedValue({ ok: true } as never);
});

describe("flushEmailOutbox", () => {
	test("empty queue → no send, zeroed result", async () => {
		outboxFindMany.mockResolvedValue([] as never);
		const res = await flushEmailOutbox();
		expect(res).toEqual({ claimed: 0, sent: 0, suppressed: 0, recipients: 0 });
		expect(send).not.toHaveBeenCalled();
	});

	test("read source is suppressed, not emailed", async () => {
		outboxFindMany.mockResolvedValue([outboxRow()] as never);
		notifFindMany.mockResolvedValue([{ id: "n1", readAt: new Date(), type: "COMMENT" }] as never);
		const res = await flushEmailOutbox();
		expect(send).not.toHaveBeenCalled();
		expect(res.suppressed).toBe(1);
		expect(stampedOutcomes()).toContain("SUPPRESSED_READ");
	});

	test("preference-off source is suppressed, not emailed", async () => {
		outboxFindMany.mockResolvedValue([outboxRow()] as never);
		notifFindMany.mockResolvedValue([{ id: "n1", readAt: null, type: "COMMENT" }] as never);
		h.decider = () => false;
		const res = await flushEmailOutbox();
		expect(send).not.toHaveBeenCalled();
		expect(res.suppressed).toBe(1);
		expect(stampedOutcomes()).toContain("SUPPRESSED_PREF");
	});

	test("coalescing: two unread notifications for one recipient → ONE email with two rows", async () => {
		outboxFindMany.mockResolvedValue([
			outboxRow({ id: "o1", sourceId: "n1" }),
			outboxRow({ id: "o2", sourceId: "n2" }),
		] as never);
		notifFindMany.mockResolvedValue([
			{ id: "n1", readAt: null, type: "COMMENT" },
			{ id: "n2", readAt: null, type: "COMMENT" },
		] as never);
		const res = await flushEmailOutbox();
		expect(send).toHaveBeenCalledTimes(1);
		const props = send.mock.calls[0][1] as any;
		expect(props.sections).toHaveLength(1);
		expect(props.sections[0].rows).toHaveLength(2);
		expect(res.sent).toBe(1);
		expect(stampedOutcomes()).toContain("SENT");
	});

	test("a provider failure releases the claim (retry next window), not stamped SENT", async () => {
		outboxFindMany.mockResolvedValue([outboxRow()] as never);
		notifFindMany.mockResolvedValue([{ id: "n1", readAt: null, type: "COMMENT" }] as never);
		send.mockResolvedValue({ ok: false, error: "bounced" } as never);
		const res = await flushEmailOutbox();
		expect(res.sent).toBe(0);
		expect(stampedOutcomes()).not.toContain("SENT");
		// claim released: an updateMany set claimedAt back to null
		expect(outboxUpdateMany.mock.calls.some((c) => (c[0] as any)?.data?.claimedAt === null)).toBe(true);
	});

	test("the claim step reclaims stale-claimed rows (orphan recovery), not just null claims", async () => {
		outboxFindMany.mockResolvedValue([] as never); // empty is fine — we only assert the claim WHERE
		await flushEmailOutbox();
		const claimWhere = (outboxUpdateMany.mock.calls[0]?.[0] as any)?.where;
		expect(claimWhere?.sentAt).toBeNull();
		expect(claimWhere?.OR).toEqual([
			{ claimedAt: null },
			{ claimedAt: { lt: expect.any(Date) } },
		]);
	});

	test("a tombstoned message is suppressed and never emailed", async () => {
		outboxFindMany.mockResolvedValue([
			outboxRow({ id: "o1", sourceType: "MESSAGE", sourceId: "m1", category: "MESSAGES" }),
		] as never);
		vi.mocked(prisma.message.findMany).mockResolvedValue([
			{ id: "m1", conversationId: "c1", senderId: null, asPageId: null, deletedAs: "USER", content: "", createdAt: new Date() },
		] as never);
		vi.mocked(prisma.conversationParticipant.findMany).mockResolvedValue([
			{ conversationId: "c1", userId: "alice", pageId: null, lastReadAt: null },
		] as never);

		await flushEmailOutbox();
		expect(send).not.toHaveBeenCalled();
		expect(stampedOutcomes()).toContain("SUPPRESSED_MISSING");
	});

	test("a page-context message row deep-links to the conversation under the page identity", async () => {
		outboxFindMany.mockResolvedValue([
			outboxRow({ id: "o1", sourceType: "MESSAGE", sourceId: "m1", category: "MESSAGES", contextPageId: "pageX" }),
		] as never);
		vi.mocked(prisma.message.findMany).mockResolvedValue([
			{ id: "m1", conversationId: "c1", senderId: "sam", asPageId: null, content: "hello there", createdAt: new Date() },
		] as never);
		vi.mocked(prisma.conversationParticipant.findMany).mockResolvedValue([
			{ conversationId: "c1", userId: null, pageId: "pageX", lastReadAt: null },
		] as never);
		// The section identity is the page (contextPageId) → must be in the page map.
		vi.mocked(prisma.page.findMany).mockResolvedValue([
			{ id: "pageX", name: "Repair Café", handle: "repair-cafe", avatarImage: null },
		] as never);
		// Both user.findMany calls (recipients + senders) share this mock: alice is the recipient (needs an
		// email), sam is the message sender.
		vi.mocked(prisma.user.findMany).mockResolvedValue([
			alice(),
			{ id: "sam", handle: "sam", firstName: "Sam", lastName: null, displayName: null, avatarImageId: null, avatarImage: null },
		] as never);

		await flushEmailOutbox();
		expect(send).toHaveBeenCalledTimes(1);
		const props = send.mock.calls[0][1] as any;
		const href = props.sections[0].rows[0].href as string;
		expect(href).toContain("/messages/c/c1");
		expect(href).toContain("asPageId=pageX");
	});

	test("an 'added' line emails as '<who> added you to <group message>', not as a quoted message", async () => {
		outboxFindMany.mockResolvedValue([
			outboxRow({ id: "o1", sourceType: "MESSAGE", sourceId: "m1", category: "MESSAGES", contextPageId: null }),
		] as never);
		vi.mocked(prisma.message.findMany).mockResolvedValue([
			{
				id: "m1", conversationId: "c1", senderId: "sam", asPageId: null, content: "", createdAt: new Date(),
				kind: "PARTICIPANT_ADDED", conversation: { name: "Book Club" },
			},
		] as never);
		vi.mocked(prisma.conversationParticipant.findMany).mockResolvedValue([
			{ conversationId: "c1", userId: "alice", pageId: null, lastReadAt: null },
		] as never);
		vi.mocked(prisma.user.findMany).mockResolvedValue([
			alice(),
			{ id: "sam", handle: "sam", firstName: "Sam", lastName: null, displayName: null, avatarImageId: null, avatarImage: null },
		] as never);

		await flushEmailOutbox();
		expect(send).toHaveBeenCalledTimes(1);
		const row = (send.mock.calls[0][1] as any).sections[0].rows[0];
		expect(row.text).toBe("Sam added you to Book Club");
		expect(row.href).toContain("/messages/c/c1");
	});

	test("message read-suppression is per recipient identity", async () => {
		const sentAt = new Date(Date.now() - 60_000);
		outboxFindMany.mockResolvedValue([
			outboxRow({ id: "o-bob", recipientUserId: "bob", sourceType: "MESSAGE", sourceId: "m1", category: "MESSAGES" }),
			outboxRow({ id: "o-alice", recipientUserId: "alice", sourceType: "MESSAGE", sourceId: "m1", category: "MESSAGES" }),
			outboxRow({ id: "o-guild", recipientUserId: "alice", contextPageId: "guild", sourceType: "MESSAGE", sourceId: "m1", category: "MESSAGES" }),
			outboxRow({ id: "o-pat", recipientUserId: "pat", sourceType: "MESSAGE", sourceId: "m1", category: "MESSAGES" }),
		] as never);
		vi.mocked(prisma.message.findMany).mockResolvedValue([
			{ id: "m1", conversationId: "g1", senderId: "sam", asPageId: null, content: "hi all", createdAt: sentAt },
		] as never);
		vi.mocked(prisma.conversationParticipant.findMany).mockResolvedValue([
			{ conversationId: "g1", userId: "bob", pageId: null, lastReadAt: new Date() }, // read after the send
			{ conversationId: "g1", userId: "alice", pageId: null, lastReadAt: null }, // unread
			{ conversationId: "g1", userId: null, pageId: "guild", lastReadAt: new Date(sentAt.getTime() - 1) }, // read before it
			// pat has left the group → no participant row
		] as never);

		await flushEmailOutbox();
		const stamped = outboxUpdateMany.mock.calls.map((c) => c[0] as any).filter((a) => a?.data?.outcome);
		const outcomeOf = (id: string) => stamped.find((a) => a.where.id.in.includes(id))?.data.outcome;
		expect(outcomeOf("o-bob")).toBe("SUPPRESSED_READ");
		expect(outcomeOf("o-pat")).toBe("SUPPRESSED_MISSING");
		expect(outcomeOf("o-alice")).not.toMatch(/^SUPPRESSED/);
		expect(outcomeOf("o-guild")).not.toMatch(/^SUPPRESSED/);
	});

	test("dead-letter: a send failure stamps aged-out rows FAILED_MAX_AGE while releasing fresh ones", async () => {
		const old = new Date(Date.now() - 48 * 60 * 60 * 1000); // > 24h → past the dead-letter horizon
		outboxFindMany.mockResolvedValue([
			outboxRow({ id: "old", sourceId: "n1", createdAt: old }),
			outboxRow({ id: "fresh", sourceId: "n2", createdAt: new Date() }),
		] as never);
		notifFindMany.mockResolvedValue([
			{ id: "n1", readAt: null, type: "COMMENT" },
			{ id: "n2", readAt: null, type: "COMMENT" },
		] as never);
		send.mockResolvedValue({ ok: false, error: "bounced" } as never);

		await flushEmailOutbox();
		// The aged row is terminally stamped; the fresh row is released for retry.
		const failedCall = outboxUpdateMany.mock.calls.find((c) => (c[0] as any)?.data?.outcome === "FAILED_MAX_AGE");
		expect((failedCall?.[0] as any)?.where?.id?.in).toEqual(["old"]);
		const releaseCall = outboxUpdateMany.mock.calls.find((c) => (c[0] as any)?.data?.claimedAt === null);
		expect((releaseCall?.[0] as any)?.where?.id?.in).toEqual(["fresh"]);
		expect(stampedOutcomes()).not.toContain("SENT");
	});
});
