/**
 * createEventUpdate (§5.5): any host may post an update, page role or not, and it speaks as its
 * author — never as the page the event is posted as. Placement and refusals live in createPost
 * (create-post-guards.test.ts); this file covers the host gate and who the attendees hear from.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/utils/server/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/utils/server/permission", async (importOriginal) => ({
	eventAuthority: (await importOriginal<typeof import("@/lib/utils/server/permission")>()).eventAuthority,
	canEditContent: vi.fn(),
}));
vi.mock("@/lib/utils/server/post", () => ({ createPost: vi.fn(async () => ({ id: "update-1" })) }));
vi.mock("@/lib/utils/server/event-news", () => ({ notifyEventAttendees: vi.fn() }));
vi.mock("@/lib/utils/server/activity", () => ({ emitActivity: vi.fn() }));
vi.mock("@/lib/utils/server/log", () => ({ logAction: vi.fn() }));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/lib/utils/server/visibility", () => ({
	lockContentSetting: vi.fn(),
	whereVisibleTo: vi.fn(),
	collectionOf: vi.fn(),
	requireViewableEvent: vi.fn(),
}));

import { createEventUpdate } from "@/lib/utils/server/event";
import { canEditContent } from "@/lib/utils/server/permission";
import { createPost } from "@/lib/utils/server/post";
import { notifyEventAttendees } from "@/lib/utils/server/event-news";
import { requireViewableEvent, type ViewerContext } from "@/lib/utils/server/visibility";

/** A page event, posted as the page, that "outside-host" hosts with no role on the page. */
const PAGE_EVENT = { id: "ev1", userId: "creator", pageId: "page-1", asPageId: "page-1", contentVisibility: "LISTED", status: "PUBLISHED" };

function asViewer(userId: string, actingPageId: string | null = null): ViewerContext & { userId: string } {
	return { userId, actingPageId } as ViewerContext & { userId: string };
}

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(requireViewableEvent).mockResolvedValue(PAGE_EVENT as never);
	vi.mocked(canEditContent).mockImplementation(async (userId, content) =>
		userId === "outside-host" && content.eventId === "ev1");
});

describe("createEventUpdate", () => {
	test("an outside host posts an update under their own name, even acting as the page", async () => {
		await createEventUpdate(asViewer("outside-host", "page-1"), "ev1", { content: " Doors at 7 " });

		expect(createPost).toHaveBeenCalledWith("outside-host", { eventId: "ev1", content: "Doors at 7", title: undefined });
		expect(notifyEventAttendees).toHaveBeenCalledWith(
			"event.update",
			"ev1",
			{ type: "USER", id: "outside-host" },
			{ authorUserId: "outside-host", body: "Doors at 7" },
		);
	});

	test("someone who can open the event but doesn't host it is refused", async () => {
		await expect(createEventUpdate(asViewer("visitor"), "ev1", { content: "hi" })).rejects.toMatchObject({ code: "forbidden" });
		expect(createPost).not.toHaveBeenCalled();
		expect(notifyEventAttendees).not.toHaveBeenCalled();
	});

	test("an event the viewer can't open is not_found, before any permission check", async () => {
		vi.mocked(requireViewableEvent).mockResolvedValue(null);
		await expect(createEventUpdate(asViewer("outside-host"), "ev1", { content: "hi" })).rejects.toMatchObject({ code: "not_found" });
		expect(canEditContent).not.toHaveBeenCalled();
	});

	test("an empty update is refused and tells no one", async () => {
		await expect(createEventUpdate(asViewer("outside-host"), "ev1", { content: "   " })).rejects.toThrow("Content is required");
		expect(createPost).not.toHaveBeenCalled();
		expect(notifyEventAttendees).not.toHaveBeenCalled();
	});
});
