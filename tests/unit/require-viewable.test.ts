/**
 * Unit tests for requireViewableEvent / requireViewablePost — the centralized fetch+gate for the
 * event/post detail & mutation routes. Covers the DRAFT-owner rule (author OR page co-manager —
 * finding 8), the PRIVATE content gate, and the missing→null (404) behavior. Prisma and the
 * permission layer are mocked so no DB/auth is required.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";
import { ContentVisibility } from "@prisma/client";
import type { ViewerContext } from "@/lib/utils/server/visibility";

vi.mock("@/lib/utils/server/prisma", () => ({
  prisma: {
    follow: { findFirst: vi.fn() },
    event: { findUnique: vi.fn() },
    post: { findUnique: vi.fn() },
  },
}));
vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));
vi.mock("@/lib/utils/server/permission", () => ({
  canEditContent: vi.fn(async (userId: string, content: { userId: string }) => content.userId === userId),
}));

import { requireViewableEvent, requireViewablePost } from "@/lib/utils/server/visibility";
import { prisma } from "@/lib/utils/server/prisma";
import { canEditContent } from "@/lib/utils/server/permission";

const ANON: ViewerContext = { userId: null, actingPageId: null, memberPageIds: [] };
const AUTHOR: ViewerContext = { userId: "owner-1", actingPageId: null, memberPageIds: [] };
const STRANGER: ViewerContext = { userId: "viewer-9", actingPageId: null, memberPageIds: [] };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.follow.findFirst).mockResolvedValue(null as never);
  vi.mocked(canEditContent).mockImplementation(async (userId: string, content: { userId: string }) => content.userId === userId);
});

describe("requireViewableEvent", () => {
  const event = (over: Partial<Record<string, unknown>> = {}) =>
    ({ id: "e1", userId: "owner-1", pageId: null, status: "PUBLISHED", contentVisibility: ContentVisibility.LISTED, ...over });

  test("missing event → null (404)", async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(null as never);
    expect(await requireViewableEvent("e1", ANON)).toBeNull();
  });

  test("published LISTED → visible to anyone", async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(event() as never);
    expect(await requireViewableEvent("e1", ANON)).not.toBeNull();
  });

  test("DRAFT → visible to its author, null for a stranger", async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(event({ status: "DRAFT" }) as never);
    expect(await requireViewableEvent("e1", AUTHOR)).not.toBeNull();
    expect(await requireViewableEvent("e1", STRANGER)).toBeNull();
    expect(await requireViewableEvent("e1", ANON)).toBeNull();
  });

  test("DRAFT spoken as a page → a page manager may see it", async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(event({ status: "DRAFT", pageId: "page-1", asPageId: "page-1", userId: "someone-else" }) as never);
    vi.mocked(canEditContent).mockResolvedValue(true);
    expect(await requireViewableEvent("e1", STRANGER)).not.toBeNull();
    expect(canEditContent).toHaveBeenCalledWith("viewer-9", expect.objectContaining({ asPageId: "page-1" }));
  });

  test("DRAFT posted to a page (author speaking) → a page manager may not see it", async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(event({ status: "DRAFT", pageId: "page-1", asPageId: null, userId: "someone-else" }) as never);
    expect(await requireViewableEvent("e1", STRANGER)).toBeNull();
  });

  test("published PRIVATE → null for a non-edge viewer, event for the owner", async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(event({ contentVisibility: ContentVisibility.PRIVATE }) as never);
    expect(await requireViewableEvent("e1", STRANGER)).toBeNull();
    expect(await requireViewableEvent("e1", AUTHOR)).not.toBeNull();
  });
});

describe("requireViewablePost", () => {
  const post = (over: Partial<Record<string, unknown>> = {}) =>
    ({ id: "p1", userId: "owner-1", pageId: null, eventId: null, status: "PUBLISHED", contentVisibility: ContentVisibility.LISTED, ...over });

  test("missing post → null (404)", async () => {
    vi.mocked(prisma.post.findUnique).mockResolvedValue(null as never);
    expect(await requireViewablePost("p1", ANON)).toBeNull();
  });

  test("DRAFT → author yes, stranger null", async () => {
    vi.mocked(prisma.post.findUnique).mockResolvedValue(post({ status: "DRAFT" }) as never);
    expect(await requireViewablePost("p1", AUTHOR)).not.toBeNull();
    expect(await requireViewablePost("p1", STRANGER)).toBeNull();
  });

  test("published PRIVATE standalone → null for a stranger, post for the author", async () => {
    vi.mocked(prisma.post.findUnique).mockResolvedValue(post({ contentVisibility: ContentVisibility.PRIVATE }) as never);
    expect(await requireViewablePost("p1", STRANGER)).toBeNull();
    expect(await requireViewablePost("p1", AUTHOR)).not.toBeNull();
  });
});

// A draft is visible to a profile that may edit it. As yourself: your roles (canEditContent).
// Acting as a page: only that page's own voice — never your personal drafts or another page's.
describe("drafts follow the profile you're on", () => {
  const EDITOR_PERSONAL: ViewerContext = { userId: "laurel", actingPageId: null, memberPageIds: ["page-a", "page-b"] };
  const EDITOR_AS_A: ViewerContext = { userId: "laurel", actingPageId: "page-a", memberPageIds: ["page-a"] };
  const draft = (over: Partial<Record<string, unknown>>) =>
    ({ id: "p1", userId: "laurel", pageId: null, asPageId: null, eventId: null, status: "DRAFT", contentVisibility: ContentVisibility.LISTED, ...over });
  // laurel edits page-a and page-b.
  const editsPages = () => vi.mocked(canEditContent).mockImplementation(async (userId: string, content: { userId: string; asPageId?: string | null }) =>
    content.asPageId ? ["page-a", "page-b"].includes(content.asPageId) : content.userId === userId);

  test("as yourself: your own draft and drafts of pages you edit", async () => {
    editsPages();
    vi.mocked(prisma.post.findUnique).mockResolvedValue(draft({}) as never);
    expect(await requireViewablePost("p1", EDITOR_PERSONAL)).not.toBeNull();
    vi.mocked(prisma.post.findUnique).mockResolvedValue(draft({ userId: "sam", pageId: "page-b", asPageId: "page-b" }) as never);
    expect(await requireViewablePost("p1", EDITOR_PERSONAL)).not.toBeNull();
  });

  test("acting as page A: page A's draft only", async () => {
    editsPages();
    vi.mocked(prisma.post.findUnique).mockResolvedValue(draft({ userId: "sam", pageId: "page-a", asPageId: "page-a" }) as never);
    expect(await requireViewablePost("p1", EDITOR_AS_A)).not.toBeNull();
  });

  test("acting as page A: not your personal draft, and not page B's even though you edit B", async () => {
    editsPages();
    vi.mocked(prisma.post.findUnique).mockResolvedValue(draft({}) as never);
    expect(await requireViewablePost("p1", EDITOR_AS_A)).toBeNull();
    vi.mocked(prisma.event.findUnique).mockResolvedValue(draft({ pageId: "page-b", asPageId: "page-b" }) as never);
    expect(await requireViewableEvent("p1", EDITOR_AS_A)).toBeNull();
    expect(canEditContent).not.toHaveBeenCalled(); // the page's own voice decides; roles aren't consulted
  });
});
