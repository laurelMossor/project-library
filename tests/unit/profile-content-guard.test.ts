/**
 * A private profile can't be Listed. Sending either visibility field is saved as the
 * allowed Content Visibility, including a request that sends only Profile Visibility.
 */
import { describe, expect, test, vi } from "vitest";
import { contentVisibilityToSave } from "@/lib/utils/server/profile-update";

vi.mock("@/lib/utils/server/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));
vi.mock("@/lib/utils/server/user", () => ({
  updateUserProfile: vi.fn(),
  personalProfileFields: {},
  publicUserEmbedFields: {},
}));
vi.mock("@/lib/utils/server/page", () => ({ updatePageProfile: vi.fn(), publicPageFields: {} }));
vi.mock("@/lib/utils/server/profile-element", () => ({ processElementsPayload: vi.fn() }));
vi.mock("@/lib/utils/server/requests", () => ({ autoApprovePendingOnUnlock: vi.fn() }));

const stored = (profileVisibility: "PUBLIC" | "PRIVATE", contentVisibility: "LISTED" | "UNLISTED" | "FOLLOWERS_ONLY") =>
  ({ profileVisibility, contentVisibility }) as const;

describe("contentVisibilityToSave", () => {
  test("private + listed is saved as followers only", () => {
    expect(contentVisibilityToSave(stored("PUBLIC", "LISTED"), {
      profileVisibility: "PRIVATE",
      contentVisibility: "LISTED",
    })).toBe("FOLLOWERS_ONLY");
  });

  test("sending only Profile Visibility Private lowers a listed profile", () => {
    expect(contentVisibilityToSave(stored("PUBLIC", "LISTED"), { profileVisibility: "PRIVATE" })).toBe("FOLLOWERS_ONLY");
  });

  test("a private profile's unlisted choice is saved as followers only", () => {
    expect(contentVisibilityToSave(stored("PUBLIC", "LISTED"), {
      profileVisibility: "PRIVATE",
      contentVisibility: "UNLISTED",
    })).toBe("FOLLOWERS_ONLY");
  });

  test("public + listed stays listed", () => {
    expect(contentVisibilityToSave(stored("PRIVATE", "FOLLOWERS_ONLY"), {
      profileVisibility: "PUBLIC",
      contentVisibility: "LISTED",
    })).toBe("LISTED");
  });

  test("going back to public leaves the Content Visibility alone", () => {
    expect(contentVisibilityToSave(stored("PRIVATE", "FOLLOWERS_ONLY"), { profileVisibility: "PUBLIC" })).toBe("FOLLOWERS_ONLY");
  });
});
