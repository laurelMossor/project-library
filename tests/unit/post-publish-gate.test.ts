/**
 * A post publishes with a title, a body, or a photo. An empty draft does not.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";

const tx = {
	$executeRaw: vi.fn().mockResolvedValue(0),
	post: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
	user: { findUnique: vi.fn().mockResolvedValue({ profileVisibility: "PUBLIC", contentVisibility: "LISTED" }) },
};

vi.mock("@/lib/utils/server/prisma", () => ({
	prisma: {
		$transaction: vi.fn(async (cb: (t: typeof tx) => unknown) => cb(tx)),
		post: { findFirst: vi.fn() },
		user: { findUnique: vi.fn().mockResolvedValue({ contentVisibility: "LISTED" }) },
		imageAttachment: { count: vi.fn().mockResolvedValue(0) },
	},
}));
vi.mock("@/lib/utils/server/permission", async (importOriginal) => ({
	contentAuthority: (await importOriginal<typeof import("@/lib/utils/server/permission")>()).contentAuthority,
	eventAuthority: (await importOriginal<typeof import("@/lib/utils/server/permission")>()).eventAuthority,
	canPostAsPage: vi.fn(),
	canEditContent: vi.fn().mockResolvedValue(true),
	canPlaceContent: vi.fn().mockResolvedValue(true),
	canModerateContent: vi.fn(),
}));
vi.mock("@/lib/utils/server/user", () => ({ publicUserEmbedFields: {} }));
vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));

import { updatePost } from "@/lib/utils/server/post";
import { prisma } from "@/lib/utils/server/prisma";

const viewer = { userId: "u1", actingPageId: null, ownUserIds: ["u1"], memberPageIds: [], canPostAsPageIds: [], hostedEventIds: [] };
const publish = (data: unknown) => updatePost(viewer, "post-1", data);

function draft(over: Record<string, unknown> = {}) {
	vi.mocked(prisma.post.findFirst).mockResolvedValue({
		id: "post-1", userId: "u1", pageId: null, asPageId: null, showOnAuthorProfile: false,
		parentPostId: null, eventId: null, status: "DRAFT", contentVisibility: "LISTED", pinnedAt: null,
		title: null, content: "", tags: [], topics: [],
		...over,
	} as never);
}

beforeEach(() => {
	vi.clearAllMocks();
	tx.post.updateMany.mockResolvedValue({ count: 1 });
	draft();
	vi.mocked(prisma.imageAttachment.count).mockResolvedValue(0 as never);
	vi.mocked(prisma.user.findUnique).mockResolvedValue({ contentVisibility: "LISTED" } as never);
});

describe("updatePost — publish gate", () => {
	test("publishes with body text", async () => {
		await expect(publish({ content: "hello", status: "PUBLISHED" })).resolves.toBeUndefined();
	});

	test("publishes with a title only", async () => {
		await expect(publish({ title: "Hello", status: "PUBLISHED" })).resolves.toBeUndefined();
	});

	test("publishes an image-only post", async () => {
		vi.mocked(prisma.imageAttachment.count).mockResolvedValue(1 as never);
		await expect(publish({ status: "PUBLISHED" })).resolves.toBeUndefined();
	});

	test("blocks a fully empty post", async () => {
		await expect(publish({ status: "PUBLISHED" })).rejects.toMatchObject({
			message: expect.stringMatching(/empty post/i),
		});
	});
});
