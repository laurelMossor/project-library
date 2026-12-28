import { describe, expect, test, vi } from "vitest";

vi.mock("@/lib/utils/server/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));

import { makeViewer } from "../helpers/viewer";
import { isContentOwner, pageViewer, personalViewer, whereVisibleTo, withCanEdit } from "@/lib/utils/server/visibility";

type Draft = { userId: string; asPageId: string | null };

function draftClauseMatches(viewer: ReturnType<typeof makeViewer>, content: Draft): boolean {
  const rule = whereVisibleTo(viewer, { id: "x" }).AND[1] as { OR: Array<Record<string, unknown>> };
  const draft = rule.OR.find((clause) => clause.status === "DRAFT") as {
    OR: Array<{ asPageId?: { in: string[] } | null; userId?: { in: string[] } }>;
  };
  return draft.OR.some((clause) => {
    if (clause.asPageId && typeof clause.asPageId === "object") {
      return content.asPageId !== null && clause.asPageId.in.includes(content.asPageId);
    }
    return content.asPageId === null && (clause.userId?.in.includes(content.userId) ?? false);
  });
}

describe("viewer constructors", () => {
  test("personalViewer keeps own ids and splits roles into the two page lists", () => {
    const viewer = personalViewer("laurel", [
      { pageId: "page-1", role: "EDITOR" },
      { pageId: "page-2", role: "MEMBER" },
    ]);
    expect(viewer).toEqual({
      userId: "laurel",
      actingPageId: null,
      ownUserIds: ["laurel"],
      memberPageIds: ["page-1", "page-2"],
      canPostAsPageIds: ["page-1"],
      hostedEventIds: [],
    });
  });

  test("pageViewer is that page only", () => {
    expect(pageViewer("laurel", "page-1")).toEqual({
      userId: "laurel",
      actingPageId: "page-1",
      ownUserIds: [],
      memberPageIds: ["page-1"],
      canPostAsPageIds: ["page-1"],
      hostedEventIds: [],
    });
  });

  test("makeViewer uses those constructors", () => {
    expect(makeViewer()).toEqual({
      userId: null, actingPageId: null, ownUserIds: [], memberPageIds: [], canPostAsPageIds: [], hostedEventIds: [],
    });
    expect(makeViewer({ userId: "laurel", actingPageId: "page-1" })).toEqual(pageViewer("laurel", "page-1"));
  });
});

describe("isContentOwner agrees with the draft clause", () => {
  const rows: Draft[] = [
    { userId: "laurel", asPageId: "page-1" },
    { userId: "mia", asPageId: null },
    { userId: "laurel", asPageId: null },
  ];
  const viewers = [
    makeViewer({ userId: "laurel", roles: [{ pageId: "page-1", role: "EDITOR" }] }),
    makeViewer({ userId: "mia", roles: [{ pageId: "page-1", role: "MEMBER" }] }),
    makeViewer({ userId: "laurel", actingPageId: "page-1" }),
    makeViewer({ userId: "laurel", actingPageId: "page-2" }),
    makeViewer(),
  ];

  test("a loaded draft matches the clause exactly when the owner check says so", () => {
    for (const viewer of viewers) {
      for (const row of rows) {
        expect(draftClauseMatches(viewer, row)).toBe(isContentOwner(viewer, row));
      }
    }
  });
});

describe("withCanEdit", () => {
  const card = { id: "event-1", userId: "creator", asPageId: null };

  test("an event's co-host can edit its card", () => {
    const cohost = makeViewer({ userId: "cohost", hostedEventIds: ["event-1"] });
    expect(withCanEdit([card], cohost, "event")[0].canEdit).toBe(true);
  });

  test("a stranger can't", () => {
    expect(withCanEdit([card], makeViewer({ userId: "stranger" }), "event")[0].canEdit).toBe(false);
  });

  test("a post row's own id is not an event", () => {
    const viewer = makeViewer({ userId: "cohost", hostedEventIds: ["event-1"] });
    expect(withCanEdit([card], viewer, "post")[0].canEdit).toBe(false);
  });
});
