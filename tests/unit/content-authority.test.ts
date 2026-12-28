/**
 * Edit vs moderate. A page editor can delete a member's post to the page
 * and cannot rewrite it. They can edit a post spoken as the page. An event's
 * hosts edit the event, and delete its updates, but only an update's author
 * edits its words (§5.5).
 */
import { describe, test, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/utils/server/prisma", () => ({
  prisma: {
    permission: { findFirst: vi.fn() },
  },
}));

import { canEditContent, canModerateContent, contentAuthority, eventAuthority } from "@/lib/utils/server/permission";
import { prisma } from "@/lib/utils/server/prisma";

beforeEach(() => vi.clearAllMocks());

/** The host role on ev1 for `hostId`; no other permissions. */
function hostOnly(hostId: string) {
  vi.mocked(prisma.permission.findFirst).mockImplementation((async (args: { where: { userId: string; resourceType: string } }) =>
    args.where.userId === hostId && args.where.resourceType === "EVENT" ? { role: "HOST" } : null) as never);
}

describe("content authority", () => {
  const memberPost = contentAuthority({ userId: "alice", pageId: "page-1", asPageId: null });
  const asPagePost = contentAuthority({ userId: "alice", pageId: "page-1", asPageId: "page-1" });

  test("the author can edit; a page editor cannot edit a member post", async () => {
    expect(await canEditContent("alice", memberPost)).toBe(true);
    vi.mocked(prisma.permission.findFirst).mockResolvedValue(null);
    expect(await canEditContent("editor", memberPost)).toBe(false);
  });

  test("page-spoken content requires a current editor, not the original author", async () => {
    vi.mocked(prisma.permission.findFirst).mockResolvedValue(null);
    expect(await canEditContent("alice", asPagePost)).toBe(false);
    vi.mocked(prisma.permission.findFirst).mockResolvedValue({ role: "EDITOR" } as never);
    expect(await canEditContent("alice", asPagePost)).toBe(true);
  });

  test("a page editor can edit a post spoken as the page, and can delete a member post", async () => {
    vi.mocked(prisma.permission.findFirst).mockResolvedValue({ role: "EDITOR" } as never);
    expect(await canEditContent("editor", asPagePost)).toBe(true);
    expect(await canModerateContent("editor", memberPost)).toBe(true);
  });

  test("an event host can edit the event without being its creator or a page editor", async () => {
    hostOnly("cohost");
    const event = eventAuthority({ id: "ev1", userId: "alice", asPageId: null, pageId: null });
    expect(event.isEventUpdate).toBe(false);
    expect(await canEditContent("cohost", event)).toBe(true);
    expect(prisma.permission.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ userId: "cohost", resourceId: "ev1", resourceType: "EVENT" }),
    }));
  });
});

describe("an update on an event (§5.5)", () => {
  const update = contentAuthority({ userId: "alice", asPageId: null, pageId: null, eventId: "ev1" });

  test("is marked as an update", () => {
    expect(update.isEventUpdate).toBe(true);
  });

  test("only its author edits it", async () => {
    hostOnly("cohost");
    expect(await canEditContent("alice", update)).toBe(true);
    expect(await canEditContent("cohost", update)).toBe(false);
  });

  test("another host of the event can delete it", async () => {
    hostOnly("cohost");
    expect(await canModerateContent("cohost", update)).toBe(true);
  });

  test("someone who doesn't host the event can't delete it", async () => {
    hostOnly("cohost");
    expect(await canModerateContent("stranger", update)).toBe(false);
  });

  test("a manager of the page the event is on can delete it", async () => {
    vi.mocked(prisma.permission.findFirst).mockImplementation((async (args: { where: { resourceType: string } }) =>
      args.where.resourceType === "PAGE" ? { role: "EDITOR" } : null) as never);
    const onPage = contentAuthority({ userId: "alice", asPageId: null, pageId: "page-1", eventId: "ev1" });
    expect(await canEditContent("editor", onPage)).toBe(false);
    expect(await canModerateContent("editor", onPage)).toBe(true);
  });

  test("a host can delete a tombstone (its author's account is gone)", async () => {
    hostOnly("cohost");
    const tombstone = contentAuthority({ userId: null, asPageId: null, pageId: null, eventId: "ev1" });
    expect(await canEditContent("cohost", tombstone)).toBe(false);
    expect(await canModerateContent("cohost", tombstone)).toBe(true);
  });
});
