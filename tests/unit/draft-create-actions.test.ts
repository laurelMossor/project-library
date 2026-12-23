/**
 * /posts/new and /events/new: a new draft speaks as the profile the session is on (the verified
 * viewer), never a client asPageId. `to` only places it, and only where that profile can post.
 * The viewer, the create utils, and the request plumbing are mocked.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));
vi.mock("@/lib/utils/server/rate-limit", () => ({ isRateLimited: vi.fn().mockResolvedValue(false) }));
vi.mock("@/lib/utils/server/visibility", () => ({
	viewerFor: vi.fn(async (userId: string, pageId: string | null) => ({
		userId, actingPageId: pageId, memberPageIds: pageId ? [pageId] : [],
	})),
	actingViewer: vi.fn(async (userId: string, pageId: string) => ({
		userId, actingPageId: pageId, memberPageIds: [pageId],
	})),
}));
vi.mock("@/lib/utils/server/post", () => ({ createPost: vi.fn(), removePost: vi.fn(), updatePost: vi.fn() }));
vi.mock("@/lib/utils/server/event", () => ({ createEvent: vi.fn(), removeEvent: vi.fn(), updateEvent: vi.fn() }));
vi.mock("@/lib/utils/server/log", () => ({ logAction: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));

import { createDraftPostAction } from "@/lib/actions/post";
import { createDraftEventAction } from "@/lib/actions/event";
import { getSessionContext } from "@/lib/utils/server/session";
import { createPost } from "@/lib/utils/server/post";
import { createEvent } from "@/lib/utils/server/event";

/** The browsing profile. The voice comes from the action's `as`, not from this. */
function onProfile(actingPageId: string | null) {
	vi.mocked(getSessionContext).mockResolvedValue({ userId: "laurel", activePageId: actingPageId });
}

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(createPost).mockResolvedValue({ id: "p1", pageId: null } as never);
	vi.mocked(createEvent).mockResolvedValue("e1");
});

describe("createDraftPostAction", () => {
	test("on your own profile → you speak, on your profile", async () => {
		onProfile(null);
		expect(await createDraftPostAction({ to: null, as: null })).toEqual({ ok: true, data: "p1" });
		expect(createPost).toHaveBeenCalledWith("laurel", { content: "", asPageId: null, pageId: null, isDraft: true });
	});

	test("on your own profile, started from a page → your voice, placed on that page", async () => {
		onProfile(null);
		await createDraftPostAction({ to: "page-c", as: null });
		expect(createPost).toHaveBeenCalledWith("laurel", expect.objectContaining({ asPageId: null, pageId: "page-c" }));
	});

	test("acting as a page → the page speaks", async () => {
		onProfile("page-a");
		await createDraftPostAction({ to: "page-a", as: "page-a" });
		expect(createPost).toHaveBeenCalledWith("laurel", expect.objectContaining({ asPageId: "page-a", pageId: null }));
	});

	test("acting as a page, started from another page → refused, nothing created", async () => {
		onProfile("page-a");
		const result = await createDraftPostAction({ to: "page-c", as: "page-a" });
		expect(result).toMatchObject({ ok: false, error: "forbidden" });
		expect(createPost).not.toHaveBeenCalled();
	});

	test("a client asPageId is ignored — the voice is the session's profile", async () => {
		onProfile(null);
		await createDraftPostAction({ to: null, as: null, asPageId: "page-z" } as never);
		expect(createPost).toHaveBeenCalledWith("laurel", expect.objectContaining({ asPageId: null }));
	});
});

describe("createDraftEventAction", () => {
	test("acting as a page → the page speaks; elsewhere → refused", async () => {
		onProfile("page-a");
		expect(await createDraftEventAction({ to: null, as: "page-a" })).toEqual({ ok: true, data: "e1" });
		expect(createEvent).toHaveBeenCalledWith("laurel", { asPageId: "page-a", pageId: null, isDraft: true });

		vi.mocked(createEvent).mockClear();
		expect(await createDraftEventAction({ to: null, as: "page-a", eventTimezone: "America/New_York" })).toEqual({ ok: true, data: "e1" });
		expect(createEvent).toHaveBeenCalledWith("laurel", {
			asPageId: "page-a", pageId: null, isDraft: true, eventTimezone: "America/New_York",
		});

		vi.mocked(createEvent).mockClear();
		expect(await createDraftEventAction({ to: "page-c", as: "page-a" })).toMatchObject({ ok: false, error: "forbidden" });
		expect(createEvent).not.toHaveBeenCalled();
	});
});
