import { describe, expect, it, vi } from "vitest";
import type { Resend } from "resend";
import { SEGMENT_NAME, sendBroadcast } from "../../scripts/announcement-broadcast";

const ok = <T>(data: T) => Promise.resolve({ data, error: null });

function fakeResend() {
	return {
		segments: {
			list: vi.fn(() => ok({ data: [{ id: "old", name: SEGMENT_NAME }, { id: "keep", name: "Other" }] })),
			remove: vi.fn(() => ok({})),
			create: vi.fn(() => ok({ id: "seg" })),
		},
		contacts: {
			list: vi.fn(() => ok({ data: [{ id: "1", email: "Old@x.test" }], has_more: false })),
			create: vi.fn(() => ok({ id: "2" })),
			segments: { add: vi.fn(() => ok({ id: "3" })) },
		},
		broadcasts: { create: vi.fn(() => ok({ id: "b" })) },
	};
}

const recipients = [{ email: "old@x.test" }, { email: "new@x.test", firstName: "New" }];
const message = { from: "a@x.test", subject: "Hi", html: "<p/>", text: "hi" };
const send = (resend: ReturnType<typeof fakeResend>) =>
	sendBroadcast(resend as unknown as Resend, recipients, message, { delayMs: 0 });

describe("sendBroadcast", () => {
	it("rebuilds only its own segment, then broadcasts to it", async () => {
		const resend = fakeResend();
		await send(resend);
		expect(resend.segments.remove).toHaveBeenCalledExactlyOnceWith("old");
		expect(resend.broadcasts.create).toHaveBeenCalledWith({ ...message, segmentId: "seg", name: "Hi", send: true });
	});

	it("never writes subscription status, so an unsubscribe is not undone", async () => {
		const resend = fakeResend();
		await send(resend);
		expect(resend.contacts.segments.add).toHaveBeenCalledExactlyOnceWith({ email: "old@x.test", segmentId: "seg" });
		expect(resend.contacts.create).toHaveBeenCalledExactlyOnceWith({
			email: "new@x.test",
			firstName: "New",
			lastName: undefined,
			segments: [{ id: "seg" }],
		});
	});

	it("does not broadcast when a recipient can't be added", async () => {
		const resend = fakeResend();
		resend.contacts.create.mockResolvedValueOnce({ data: null, error: { message: "nope" } } as never);
		await expect(send(resend)).rejects.toThrow("new@x.test: nope");
		expect(resend.broadcasts.create).not.toHaveBeenCalled();
	});
});
