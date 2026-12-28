/**
 * Permission utility tests — canPostAsPage, canManagePage
 *
 * These are the gatekeepers for all "act as a Page" operations.
 * Prisma is mocked so no DB connection is required.
 */
import { describe, test, expect, vi, beforeEach } from "vitest";
import { PermissionRole, ResourceType } from "@prisma/client";

vi.mock("@/lib/utils/server/prisma", () => ({
  prisma: {
    permission: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      groupBy: vi.fn(),
    },
    page: { findMany: vi.fn() },
  },
}));

import {
  canEditContent,
  canModerateContent,
  canPostAsPage,
  canManagePage,
  canActAsEntity,
  getActingRole,
  isSelfServiceRole,
  wouldRemoveLastAdmin,
  getPageRoles,
  getSoleAdminPages,
  getSuccessorAdminIds,
  getEventHostUserIds,
} from "@/lib/utils/server/permission";
import { prisma } from "@/lib/utils/server/prisma";

const makePermission = (role: PermissionRole) => ({
  id: "perm-1",
  userId: "user-1",
  resourceId: "page-1",
  resourceType: ResourceType.PAGE,
  role,
  createdAt: new Date(),
  updatedAt: new Date(),
});

// ---------------------------------------------------------------------------
// canPostAsPage — ADMIN or EDITOR may act as a page
// ---------------------------------------------------------------------------
describe("canPostAsPage", () => {
  beforeEach(() => vi.clearAllMocks());

  test("ADMIN → allowed", async () => {
    vi.mocked(prisma.permission.findFirst).mockResolvedValue(makePermission(PermissionRole.ADMIN));
    expect(await canPostAsPage("user-1", "page-1")).toBe(true);
  });

  test("EDITOR → allowed", async () => {
    vi.mocked(prisma.permission.findFirst).mockResolvedValue(makePermission(PermissionRole.EDITOR));
    expect(await canPostAsPage("user-1", "page-1")).toBe(true);
  });

  // Prisma returns null when MEMBER role doesn't match the [ADMIN, EDITOR] filter
  test("MEMBER → denied", async () => {
    vi.mocked(prisma.permission.findFirst).mockResolvedValue(null);
    expect(await canPostAsPage("user-1", "page-1")).toBe(false);
  });

  test("no permission record → denied", async () => {
    vi.mocked(prisma.permission.findFirst).mockResolvedValue(null);
    expect(await canPostAsPage("user-1", "page-1")).toBe(false);
  });

  test("non-existent pageId → denied", async () => {
    vi.mocked(prisma.permission.findFirst).mockResolvedValue(null);
    expect(await canPostAsPage("user-1", "page-nonexistent")).toBe(false);
  });

  test("queries with correct userId, pageId, resourceType, and roles", async () => {
    vi.mocked(prisma.permission.findFirst).mockResolvedValue(null);
    await canPostAsPage("user-1", "page-1");
    expect(vi.mocked(prisma.permission.findFirst)).toHaveBeenCalledWith({
      where: {
        userId: "user-1",
        resourceId: "page-1",
        resourceType: ResourceType.PAGE,
        role: { in: [PermissionRole.ADMIN, PermissionRole.EDITOR] },
      },
    });
  });
});

describe("getActingRole", () => {
  beforeEach(() => vi.clearAllMocks());

  test("ADMIN → the role, from one findUnique", async () => {
    vi.mocked(prisma.permission.findUnique).mockResolvedValue(makePermission(PermissionRole.ADMIN));
    expect(await getActingRole("user-1", "page-1")).toBe(PermissionRole.ADMIN);
    expect(prisma.permission.findUnique).toHaveBeenCalledWith({
      where: {
        userId_resourceId_resourceType: {
          userId: "user-1",
          resourceId: "page-1",
          resourceType: ResourceType.PAGE,
        },
      },
    });
    expect(prisma.permission.findFirst).not.toHaveBeenCalled();
  });

  test("EDITOR → the role", async () => {
    vi.mocked(prisma.permission.findUnique).mockResolvedValue(makePermission(PermissionRole.EDITOR));
    expect(await getActingRole("user-1", "page-1")).toBe(PermissionRole.EDITOR);
  });

  test("MEMBER → null", async () => {
    vi.mocked(prisma.permission.findUnique).mockResolvedValue(makePermission(PermissionRole.MEMBER));
    expect(await getActingRole("user-1", "page-1")).toBeNull();
  });

  test("no row → null", async () => {
    vi.mocked(prisma.permission.findUnique).mockResolvedValue(null);
    expect(await getActingRole("user-1", "page-1")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// canManagePage — ADMIN only (e.g. page settings, member management)
// ---------------------------------------------------------------------------
describe("canManagePage", () => {
  beforeEach(() => vi.clearAllMocks());

  test("ADMIN → allowed", async () => {
    vi.mocked(prisma.permission.findFirst).mockResolvedValue(makePermission(PermissionRole.ADMIN));
    expect(await canManagePage("user-1", "page-1")).toBe(true);
  });

  test("EDITOR → denied (manage requires ADMIN)", async () => {
    vi.mocked(prisma.permission.findFirst).mockResolvedValue(null);
    expect(await canManagePage("user-1", "page-1")).toBe(false);
    // Confirm only ADMIN is in the role filter
    expect(vi.mocked(prisma.permission.findFirst)).toHaveBeenCalledWith({
      where: {
        userId: "user-1",
        resourceId: "page-1",
        resourceType: ResourceType.PAGE,
        role: { in: [PermissionRole.ADMIN] },
      },
    });
  });

  test("no permission → denied", async () => {
    vi.mocked(prisma.permission.findFirst).mockResolvedValue(null);
    expect(await canManagePage("user-1", "page-1")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// canActAsEntity — unified permission gate for manage routes (/profile, /connections, /settings)
// ---------------------------------------------------------------------------
// The shape passed in matches what `findEntityByHandle` returns: exactly one
// of `user` / `page` is populated. We test both branches plus the edge cases
// (entity has neither, entity has both — defensive).
describe("canActAsEntity", () => {
  beforeEach(() => vi.clearAllMocks());

  // Minimal shape — only the fields canActAsEntity actually reads.
  const userEntity = (id: string) => ({ user: { id } as never, page: null });
  const pageEntity = (id: string) => ({ user: null, page: { id } as never });

  // --- User branch: caller must be that user ---
  test("User entity, caller IS that user → allowed", async () => {
    expect(await canActAsEntity("user-1", userEntity("user-1"))).toBe(true);
  });

  test("User entity, caller is a different user → denied", async () => {
    expect(await canActAsEntity("user-2", userEntity("user-1"))).toBe(false);
  });

  // --- Page branch: ADMIN or EDITOR allowed ---
  test("Page entity, caller is ADMIN → allowed", async () => {
    vi.mocked(prisma.permission.findFirst).mockResolvedValue(makePermission(PermissionRole.ADMIN));
    expect(await canActAsEntity("user-1", pageEntity("page-1"))).toBe(true);
  });

  test("Page entity, caller is EDITOR → allowed", async () => {
    vi.mocked(prisma.permission.findFirst).mockResolvedValue(makePermission(PermissionRole.EDITOR));
    expect(await canActAsEntity("user-1", pageEntity("page-1"))).toBe(true);
  });

  test("Page entity, caller has no permission → denied", async () => {
    vi.mocked(prisma.permission.findFirst).mockResolvedValue(null);
    expect(await canActAsEntity("user-1", pageEntity("page-1"))).toBe(false);
  });

  test("Page entity, query uses correct PAGE resource type and ADMIN+EDITOR roles", async () => {
    vi.mocked(prisma.permission.findFirst).mockResolvedValue(null);
    await canActAsEntity("user-1", pageEntity("page-1"));
    expect(vi.mocked(prisma.permission.findFirst)).toHaveBeenCalledWith({
      where: {
        userId: "user-1",
        resourceId: "page-1",
        resourceType: ResourceType.PAGE,
        role: { in: [PermissionRole.ADMIN, PermissionRole.EDITOR] },
      },
    });
  });

  // --- Edge: entity with neither populated (shouldn't happen with
  // findEntityByHandle, but defend against it anyway) ---
  test("entity with neither user nor page → denied", async () => {
    expect(await canActAsEntity("user-1", { user: null, page: null })).toBe(false);
  });

  // --- Edge: short-circuits to user branch when both are populated ---
  // findEntityByHandle never returns this shape (mutually exclusive @unique
  // FKs), but the function semantics prefer User.
  test("entity with both user and page → checks user branch only (does not hit DB)", async () => {
    const result = await canActAsEntity("user-1", {
      user: { id: "user-1" } as never,
      page: { id: "page-1" } as never,
    });
    expect(result).toBe(true);
    expect(vi.mocked(prisma.permission.findFirst)).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// isSelfServiceRole — null or MEMBER may use the self-service join/leave flow
// ---------------------------------------------------------------------------
describe("isSelfServiceRole", () => {
  test("null (no role yet) → true", () => {
    expect(isSelfServiceRole(null)).toBe(true);
  });
  test("MEMBER → true", () => {
    expect(isSelfServiceRole(PermissionRole.MEMBER)).toBe(true);
  });
  test("EDITOR → false", () => {
    expect(isSelfServiceRole(PermissionRole.EDITOR)).toBe(false);
  });
  test("ADMIN → false", () => {
    expect(isSelfServiceRole(PermissionRole.ADMIN)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// wouldRemoveLastAdmin — guards remove AND demote of the sole admin
// ---------------------------------------------------------------------------
describe("wouldRemoveLastAdmin", () => {
  beforeEach(() => vi.clearAllMocks());

  test("target is the only ADMIN → true (blocks remove/demote)", async () => {
    vi.mocked(prisma.permission.findUnique).mockResolvedValue(makePermission(PermissionRole.ADMIN));
    vi.mocked(prisma.permission.count).mockResolvedValue(1);
    expect(await wouldRemoveLastAdmin("page-1", "user-1")).toBe(true);
  });

  test("target is an ADMIN but others remain → false", async () => {
    vi.mocked(prisma.permission.findUnique).mockResolvedValue(makePermission(PermissionRole.ADMIN));
    vi.mocked(prisma.permission.count).mockResolvedValue(2);
    expect(await wouldRemoveLastAdmin("page-1", "user-1")).toBe(false);
  });

  test("target is not an ADMIN → false without counting (can't orphan)", async () => {
    vi.mocked(prisma.permission.findUnique).mockResolvedValue(makePermission(PermissionRole.MEMBER));
    expect(await wouldRemoveLastAdmin("page-1", "user-1")).toBe(false);
    expect(vi.mocked(prisma.permission.count)).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// getPageRoles — every role, no filter (must keep MEMBER). One read feeds both viewer lists.
// ---------------------------------------------------------------------------
describe("getPageRoles", () => {
  beforeEach(() => vi.clearAllMocks());

  test("returns every page role, with NO role filter", async () => {
    vi.mocked(prisma.permission.findMany).mockResolvedValue([
      { resourceId: "p-admin", role: "ADMIN" },
      { resourceId: "p-editor", role: "EDITOR" },
      { resourceId: "p-member", role: "MEMBER" },
    ] as never);
    expect(await getPageRoles("user-1")).toEqual([
      { pageId: "p-admin", role: "ADMIN" },
      { pageId: "p-editor", role: "EDITOR" },
      { pageId: "p-member", role: "MEMBER" },
    ]);
    const where = vi.mocked(prisma.permission.findMany).mock.calls[0][0]?.where as Record<string, unknown>;
    expect(where).toEqual({ userId: "user-1", resourceType: ResourceType.PAGE });
    expect(where).not.toHaveProperty("role");
  });

  test("no rows → empty array", async () => {
    vi.mocked(prisma.permission.findMany).mockResolvedValue([] as never);
    expect(await getPageRoles("user-1")).toEqual([]);
  });
});

describe("getSoleAdminPages", () => {
  beforeEach(() => vi.clearAllMocks());

  test("returns the page whose only admin is this user", async () => {
    vi.mocked(prisma.permission.groupBy).mockResolvedValue([
      { resourceId: "p1", _max: { userId: "user-1" } },
      { resourceId: "p2", _max: { userId: "someone-else" } },
    ] as never);
    vi.mocked(prisma.page.findMany)
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([{ id: "p1", name: "Guild", handle: "guild" }] as never);

    await expect(getSoleAdminPages("user-1")).resolves.toEqual([
      { id: "p1", name: "Guild", handle: "guild" },
    ]);
  });

  test("includes a page the user created that has no admin left", async () => {
    vi.mocked(prisma.permission.groupBy)
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([] as never);
    vi.mocked(prisma.page.findMany)
      .mockResolvedValueOnce([{ id: "orphan" }] as never)
      .mockResolvedValueOnce([{ id: "orphan", name: "Empty", handle: "empty" }] as never);

    await expect(getSoleAdminPages("user-1")).resolves.toEqual([
      { id: "orphan", name: "Empty", handle: "empty" },
    ]);
  });
});

describe("getSuccessorAdminIds", () => {
  beforeEach(() => vi.clearAllMocks());

  test("keeps the earliest remaining admin per page", async () => {
    vi.mocked(prisma.permission.findMany).mockResolvedValue([
      { resourceId: "p1", userId: "early" },
      { resourceId: "p1", userId: "later" },
      { resourceId: "p2", userId: "only" },
    ] as never);

    const map = await getSuccessorAdminIds(["p1", "p2"], "user-1", prisma);
    expect(map.get("p1")).toBe("early");
    expect(map.get("p2")).toBe("only");
    expect(prisma.permission.findMany).toHaveBeenCalledWith(expect.objectContaining({
      orderBy: { createdAt: "asc" },
    }));
  });
});

describe("canEditContent and canModerateContent", () => {
  beforeEach(() => vi.clearAllMocks());

  test("the author edits a member post; a page editor can delete it and cannot rewrite it", async () => {
    const post = { userId: "author", asPageId: null, pageId: "page-1", isEventUpdate: false };
    expect(await canEditContent("author", post)).toBe(true);
    expect(await canEditContent("editor", post)).toBe(false);

    vi.mocked(prisma.permission.findFirst).mockResolvedValue(makePermission(PermissionRole.EDITOR));
    expect(await canModerateContent("editor", post)).toBe(true);
  });

  test("a current editor edits page-spoken content; losing the role removes that", async () => {
    const event = { userId: "author", asPageId: "page-1", pageId: "page-1", isEventUpdate: false };
    vi.mocked(prisma.permission.findFirst).mockResolvedValue(makePermission(PermissionRole.EDITOR));
    expect(await canEditContent("editor", event)).toBe(true);

    vi.mocked(prisma.permission.findFirst).mockResolvedValue(null);
    expect(await canEditContent("author", event)).toBe(false);
    expect(await canModerateContent("author", event)).toBe(false);
  });
});

describe("getEventHostUserIds", () => {
  beforeEach(() => vi.clearAllMocks());

  test("reads only the event's host rows, longest-standing first", async () => {
    vi.mocked(prisma.permission.findMany).mockResolvedValue([{ userId: "first" }, { userId: "second" }] as never);
    expect(await getEventHostUserIds("ev1")).toEqual(["first", "second"]);
    expect(prisma.permission.findMany).toHaveBeenCalledWith({
      where: { resourceId: "ev1", resourceType: ResourceType.EVENT, role: PermissionRole.HOST },
      orderBy: { createdAt: "asc" },
      select: { userId: true },
    });
  });
});
