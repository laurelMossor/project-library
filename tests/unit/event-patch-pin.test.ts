/**
 * Pinning an event counts that page's pins only, and the server sets the time.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";

const tx = {
  event: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
  post: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
};

vi.mock("@/lib/utils/server/prisma", () => ({
  prisma: {
    $transaction: vi.fn(async (cb: (t: typeof tx) => unknown) => cb(tx)),
    event: { findFirst: vi.fn(), count: vi.fn().mockResolvedValue(0) },
    post: { count: vi.fn().mockResolvedValue(0) },
    page: { findUnique: vi.fn().mockResolvedValue({ contentVisibility: "LISTED" }) },
  },
}));
vi.mock("@/lib/utils/server/permission", () => ({
  canPostAsPage: vi.fn(),
  canEditContent: vi.fn().mockResolvedValue(true),
  canPlaceContent: vi.fn().mockResolvedValue(true),
  canModerateContent: vi.fn(),
  contentAuthority: (row: unknown) => row,
  grantPermission: vi.fn(),
  revokePermission: vi.fn(),
}));
vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));
vi.mock("@/lib/utils/server/storage", () => ({ removeStoragePaths: vi.fn() }));

import { updateEvent } from "@/lib/utils/server/event";
import { prisma } from "@/lib/utils/server/prisma";
import { canPostAsPage } from "@/lib/utils/server/permission";

const patch = (data: unknown) => updateEvent({
  userId: "member", actingPageId: null, ownUserIds: ["member"], memberPageIds: [], canPostAsPageIds: [], hostedEventIds: [],
}, "ev1", data);

beforeEach(() => {
  vi.clearAllMocks();
  tx.event.updateMany.mockResolvedValue({ count: 1 });
  vi.mocked(prisma.event.findFirst).mockResolvedValue({
    id: "ev1", userId: "member", pageId: "page-A", asPageId: null, showOnAuthorProfile: false,
    status: "PUBLISHED", contentVisibility: "LISTED", pinnedAt: null,
    title: "Show", content: "Come", tags: [], topics: [],
    eventDateTime: new Date("2026-06-01T18:00:00Z"), eventTimezone: "America/Los_Angeles",
    location: "Portland", latitude: null, longitude: null,
  } as never);
  vi.mocked(prisma.event.count).mockResolvedValue(0);
  vi.mocked(prisma.page.findUnique).mockResolvedValue({ contentVisibility: "LISTED" } as never);
});

describe("updateEvent pins", () => {
  test("a page pin counts only that page's pins", async () => {
    vi.mocked(canPostAsPage).mockResolvedValue(true);
    await patch({ pinned: true });
    expect(prisma.event.count).toHaveBeenCalledWith({
      where: { pageId: "page-A", pinnedAt: { not: null }, id: { not: "ev1" } },
    });
    expect(tx.event.updateMany).toHaveBeenCalled();
  });

  test("the author cannot unpin a page event", async () => {
    vi.mocked(canPostAsPage).mockResolvedValue(false);
    vi.mocked(prisma.event.findFirst).mockResolvedValue({
      id: "ev1", userId: "member", pageId: "page-A", asPageId: null, showOnAuthorProfile: false,
      status: "PUBLISHED", contentVisibility: "LISTED", pinnedAt: new Date("2026-01-01"),
      title: "Show", content: "Come", tags: [], topics: [],
      eventDateTime: new Date("2026-06-01T18:00:00Z"), eventTimezone: "America/Los_Angeles",
      location: "Portland", latitude: null, longitude: null,
    } as never);
    await expect(patch({ pinned: false })).rejects.toMatchObject({ code: "forbidden" });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe("updateEvent field checks", () => {
  test("a bad timezone is refused before any write", async () => {
    await expect(patch({ eventTimezone: "Nope" })).rejects.toThrow();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  test("an end at or before the start is refused", async () => {
    await expect(patch({ eventEndDateTime: new Date("2026-06-01T18:00:00Z") })).rejects.toThrow(
      "Event end must be after the start",
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
