/**
 * setContentVoiceAction: re-place a draft in a new voice, the write that runs before the author
 * picker switches profile. It checks the voice first, never touches the session, and never refreshes
 * (the switch's own refresh renders the page as the new profile). The session, the permission check,
 * and the post/event writes are mocked.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));
vi.mock("@/lib/utils/server/rate-limit", () => ({ isRateLimited: vi.fn().mockResolvedValue(false) }));
vi.mock("@/lib/utils/server/permission", () => ({ canPostAsPage: vi.fn() }));
vi.mock("@/lib/utils/server/visibility", () => ({
	viewerContextFor: vi.fn(async (ctx: { userId: string }) => ({ userId: ctx.userId, actingPageId: "page-b", memberPageIds: ["page-b"] })),
}));
vi.mock("@/lib/utils/server/post", () => ({ updatePost: vi.fn() }));
vi.mock("@/lib/utils/server/event", () => ({ updateEvent: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));

import { setContentVoiceAction } from "@/lib/actions/content-voice";
import { getSessionContext } from "@/lib/utils/server/session";
import { canPostAsPage } from "@/lib/utils/server/permission";
import { updatePost } from "@/lib/utils/server/post";
import { updateEvent } from "@/lib/utils/server/event";
import { DomainError } from "@/lib/utils/server/domain-error";
import { refresh } from "next/cache";

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(getSessionContext).mockResolvedValue({ userId: "laurel", activePageId: "page-b" });
	vi.mocked(canPostAsPage).mockResolvedValue(true);
});

describe("setContentVoiceAction", () => {
	test("a page voice: re-places the draft on that page, as the current profile, with no refresh", async () => {
		expect(await setContentVoiceAction({ kind: "post", id: "p1", pageId: "page-a" })).toEqual({ ok: true, data: undefined });
		expect(canPostAsPage).toHaveBeenCalledWith("laurel", "page-a");
		expect(updatePost).toHaveBeenCalledWith(expect.objectContaining({ actingPageId: "page-b" }), "p1", { asPageId: "page-a" });
		expect(refresh).not.toHaveBeenCalled();
	});

	test("your own voice: the draft goes back to your profile (placement reset)", async () => {
		await setContentVoiceAction({ kind: "event", id: "e1", pageId: null });
		expect(canPostAsPage).not.toHaveBeenCalled();
		expect(updateEvent).toHaveBeenCalledWith(expect.anything(), "e1", { asPageId: null, pageId: null, showOnAuthorProfile: false });
	});

	test("a voice you can't act as → forbidden, nothing written", async () => {
		vi.mocked(canPostAsPage).mockResolvedValue(false);
		expect(await setContentVoiceAction({ kind: "post", id: "p1", pageId: "page-a" })).toMatchObject({ ok: false, error: "forbidden" });
		expect(updatePost).not.toHaveBeenCalled();
	});

	test("a refused write (e.g. no longer a draft) → the error comes back, so the picker doesn't switch", async () => {
		vi.mocked(updatePost).mockRejectedValue(new DomainError("Placement can only change while the post is a draft"));
		expect((await setContentVoiceAction({ kind: "post", id: "p1", pageId: "page-a" })).ok).toBe(false);
	});

	test("an unknown kind → invalid, nothing written", async () => {
		expect((await setContentVoiceAction({ kind: "page" as never, id: "x", pageId: null })).ok).toBe(false);
		expect(updatePost).not.toHaveBeenCalled();
		expect(updateEvent).not.toHaveBeenCalled();
	});
});
