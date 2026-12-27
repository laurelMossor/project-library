import { describe, expect, it, vi } from "vitest";
import type { Resend } from "resend";
import { sendAnnouncement } from "../../scripts/announcement-send";

type Call = [{ to: string }[], { idempotencyKey: string }];

const fakeResend = () => ({ batch: { send: vi.fn(async (..._call: Call) => ({ error: null as null | { message: string } })) } });
const recipients = Array.from({ length: 150 }, (_, i) => ({ email: `m${i}@x.test` }));
const message = { from: "a@x.test", subject: "Hi", html: "<p/>", text: "hi" };
const send = (resend: ReturnType<typeof fakeResend>) =>
	sendAnnouncement(resend as unknown as Resend, recipients, message, { delayMs: 0 });

describe("sendAnnouncement", () => {
	it("sends one email per recipient, 100 to a batch", async () => {
		const resend = fakeResend();
		await send(resend);
		const batches = resend.batch.send.mock.calls.map(([batch]) => batch);
		expect(batches.map((b) => b.length)).toEqual([100, 50]);
		expect(batches[1][0]).toEqual({ ...message, to: "m100@x.test" });
	});

	it("reuses the same keys on a retry, so nobody is emailed twice", async () => {
		const resend = fakeResend();
		await send(resend);
		await send(resend);
		const keys = resend.batch.send.mock.calls.map(([, o]) => o.idempotencyKey);
		expect(keys.slice(2)).toEqual(keys.slice(0, 2));
		expect(keys[0]).not.toEqual(keys[1]);
	});

	it("stops at a failed batch and says how many went out", async () => {
		const resend = fakeResend();
		resend.batch.send.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: { message: "quota" } });
		await expect(send(resend)).rejects.toThrow("quota (100 of 150 sent)");
	});
});
