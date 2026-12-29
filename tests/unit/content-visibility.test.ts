import { describe, expect, test } from "vitest";
import type { ContentVisibility } from "@prisma/client";
import {
  AUDIENCE_ORDER,
  CONTENT_VISIBILITY,
  allowedContentSetting,
  carryVisibilityOver,
  draftVisibilityField,
  isContentVisibility,
  isVisibilityAllowed,
  visibilitiesMovedBy,
  whoIsSpeaking,
  contentVisibilityToSave,
  isTopLevelDraft,
  NEW_PROFILE_VISIBILITY,
  visibilityOption,
  type Speaker,
} from "@/lib/const/content-visibility";

type Row = [ContentVisibility, Speaker, ContentVisibility, ContentVisibility, ContentVisibility];

/** visibility, speaker, from, to, result. The whole cartesian product, written out. */
const CARRY: Row[] = [
  ["LISTED", "PROFILE_ITSELF", "LISTED", "LISTED", "LISTED"],
  ["LISTED", "PROFILE_ITSELF", "LISTED", "UNLISTED", "UNLISTED"],
  ["LISTED", "PROFILE_ITSELF", "LISTED", "FOLLOWERS_ONLY", "FOLLOWERS_ONLY"],
  ["LISTED", "PROFILE_ITSELF", "UNLISTED", "LISTED", "LISTED"],
  ["LISTED", "PROFILE_ITSELF", "UNLISTED", "UNLISTED", "LISTED"],
  ["LISTED", "PROFILE_ITSELF", "UNLISTED", "FOLLOWERS_ONLY", "LISTED"],
  ["LISTED", "PROFILE_ITSELF", "FOLLOWERS_ONLY", "LISTED", "LISTED"],
  ["LISTED", "PROFILE_ITSELF", "FOLLOWERS_ONLY", "UNLISTED", "LISTED"],
  ["LISTED", "PROFILE_ITSELF", "FOLLOWERS_ONLY", "FOLLOWERS_ONLY", "LISTED"],
  ["LISTED", "PERSON_ON_PAGE", "LISTED", "LISTED", "LISTED"],
  ["LISTED", "PERSON_ON_PAGE", "LISTED", "UNLISTED", "UNLISTED"],
  ["LISTED", "PERSON_ON_PAGE", "LISTED", "FOLLOWERS_ONLY", "FOLLOWERS_ONLY"],
  ["LISTED", "PERSON_ON_PAGE", "UNLISTED", "LISTED", "LISTED"],
  ["LISTED", "PERSON_ON_PAGE", "UNLISTED", "UNLISTED", "UNLISTED"],
  ["LISTED", "PERSON_ON_PAGE", "UNLISTED", "FOLLOWERS_ONLY", "FOLLOWERS_ONLY"],
  ["LISTED", "PERSON_ON_PAGE", "FOLLOWERS_ONLY", "LISTED", "LISTED"],
  ["LISTED", "PERSON_ON_PAGE", "FOLLOWERS_ONLY", "UNLISTED", "UNLISTED"],
  ["LISTED", "PERSON_ON_PAGE", "FOLLOWERS_ONLY", "FOLLOWERS_ONLY", "FOLLOWERS_ONLY"],
  ["UNLISTED", "PROFILE_ITSELF", "LISTED", "LISTED", "UNLISTED"],
  ["UNLISTED", "PROFILE_ITSELF", "LISTED", "UNLISTED", "UNLISTED"],
  ["UNLISTED", "PROFILE_ITSELF", "LISTED", "FOLLOWERS_ONLY", "UNLISTED"],
  ["UNLISTED", "PROFILE_ITSELF", "UNLISTED", "LISTED", "LISTED"],
  ["UNLISTED", "PROFILE_ITSELF", "UNLISTED", "UNLISTED", "UNLISTED"],
  ["UNLISTED", "PROFILE_ITSELF", "UNLISTED", "FOLLOWERS_ONLY", "FOLLOWERS_ONLY"],
  ["UNLISTED", "PROFILE_ITSELF", "FOLLOWERS_ONLY", "LISTED", "UNLISTED"],
  ["UNLISTED", "PROFILE_ITSELF", "FOLLOWERS_ONLY", "UNLISTED", "UNLISTED"],
  ["UNLISTED", "PROFILE_ITSELF", "FOLLOWERS_ONLY", "FOLLOWERS_ONLY", "UNLISTED"],
  ["UNLISTED", "PERSON_ON_PAGE", "LISTED", "LISTED", "UNLISTED"],
  ["UNLISTED", "PERSON_ON_PAGE", "LISTED", "UNLISTED", "UNLISTED"],
  ["UNLISTED", "PERSON_ON_PAGE", "LISTED", "FOLLOWERS_ONLY", "FOLLOWERS_ONLY"],
  ["UNLISTED", "PERSON_ON_PAGE", "UNLISTED", "LISTED", "LISTED"],
  ["UNLISTED", "PERSON_ON_PAGE", "UNLISTED", "UNLISTED", "UNLISTED"],
  ["UNLISTED", "PERSON_ON_PAGE", "UNLISTED", "FOLLOWERS_ONLY", "FOLLOWERS_ONLY"],
  ["UNLISTED", "PERSON_ON_PAGE", "FOLLOWERS_ONLY", "LISTED", "UNLISTED"],
  ["UNLISTED", "PERSON_ON_PAGE", "FOLLOWERS_ONLY", "UNLISTED", "UNLISTED"],
  ["UNLISTED", "PERSON_ON_PAGE", "FOLLOWERS_ONLY", "FOLLOWERS_ONLY", "FOLLOWERS_ONLY"],
  ["FOLLOWERS_ONLY", "PROFILE_ITSELF", "LISTED", "LISTED", "FOLLOWERS_ONLY"],
  ["FOLLOWERS_ONLY", "PROFILE_ITSELF", "LISTED", "UNLISTED", "FOLLOWERS_ONLY"],
  ["FOLLOWERS_ONLY", "PROFILE_ITSELF", "LISTED", "FOLLOWERS_ONLY", "FOLLOWERS_ONLY"],
  ["FOLLOWERS_ONLY", "PROFILE_ITSELF", "UNLISTED", "LISTED", "FOLLOWERS_ONLY"],
  ["FOLLOWERS_ONLY", "PROFILE_ITSELF", "UNLISTED", "UNLISTED", "FOLLOWERS_ONLY"],
  ["FOLLOWERS_ONLY", "PROFILE_ITSELF", "UNLISTED", "FOLLOWERS_ONLY", "FOLLOWERS_ONLY"],
  ["FOLLOWERS_ONLY", "PROFILE_ITSELF", "FOLLOWERS_ONLY", "LISTED", "LISTED"],
  ["FOLLOWERS_ONLY", "PROFILE_ITSELF", "FOLLOWERS_ONLY", "UNLISTED", "UNLISTED"],
  ["FOLLOWERS_ONLY", "PROFILE_ITSELF", "FOLLOWERS_ONLY", "FOLLOWERS_ONLY", "FOLLOWERS_ONLY"],
  ["FOLLOWERS_ONLY", "PERSON_ON_PAGE", "LISTED", "LISTED", "FOLLOWERS_ONLY"],
  ["FOLLOWERS_ONLY", "PERSON_ON_PAGE", "LISTED", "UNLISTED", "FOLLOWERS_ONLY"],
  ["FOLLOWERS_ONLY", "PERSON_ON_PAGE", "LISTED", "FOLLOWERS_ONLY", "FOLLOWERS_ONLY"],
  ["FOLLOWERS_ONLY", "PERSON_ON_PAGE", "UNLISTED", "LISTED", "FOLLOWERS_ONLY"],
  ["FOLLOWERS_ONLY", "PERSON_ON_PAGE", "UNLISTED", "UNLISTED", "FOLLOWERS_ONLY"],
  ["FOLLOWERS_ONLY", "PERSON_ON_PAGE", "UNLISTED", "FOLLOWERS_ONLY", "FOLLOWERS_ONLY"],
  ["FOLLOWERS_ONLY", "PERSON_ON_PAGE", "FOLLOWERS_ONLY", "LISTED", "LISTED"],
  ["FOLLOWERS_ONLY", "PERSON_ON_PAGE", "FOLLOWERS_ONLY", "UNLISTED", "UNLISTED"],
  ["FOLLOWERS_ONLY", "PERSON_ON_PAGE", "FOLLOWERS_ONLY", "FOLLOWERS_ONLY", "FOLLOWERS_ONLY"],
];

describe("carryVisibilityOver", () => {
  test.each(CARRY)("%s as %s from %s to %s → %s", (visibility, speaker, from, to, expected) => {
    const once = carryVisibilityOver({ visibility, speaker, from, to });
    expect(once).toBe(expected);
    expect(carryVisibilityOver({ visibility: once, speaker, from, to })).toBe(once);
    if (speaker === "PERSON_ON_PAGE") {
      expect(CONTENT_VISIBILITY[once].order).toBeGreaterThanOrEqual(CONTENT_VISIBILITY[to].order);
    }
  });

  test("every visibility a change moves lands on the new Content Visibility", () => {
    const visibilities: ContentVisibility[] = ["LISTED", "UNLISTED", "FOLLOWERS_ONLY"];
    const speakers: Speaker[] = ["PROFILE_ITSELF", "PERSON_ON_PAGE"];
    for (const speaker of speakers) {
      for (const from of visibilities) {
        for (const to of visibilities) {
          const moving = visibilitiesMovedBy(speaker, from, to);
          const byRow = visibilities.filter((visibility) => carryVisibilityOver({ visibility, speaker, from, to }) !== visibility);
          expect(moving).toEqual(byRow);
          for (const visibility of moving) {
            expect(carryVisibilityOver({ visibility, speaker, from, to })).toBe(to);
          }
        }
      }
    }
  });
});

describe("isVisibilityAllowed and allowedContentSetting", () => {
  test("the profile itself may use any visibility; a member post may not pass its page", () => {
    for (const visibility of ["LISTED", "UNLISTED", "FOLLOWERS_ONLY"] as const) {
      expect(isVisibilityAllowed(visibility, "PROFILE_ITSELF", "FOLLOWERS_ONLY")).toBe(true);
      expect(isVisibilityAllowed(visibility, "PERSON_ON_PAGE", "FOLLOWERS_ONLY")).toBe(visibility === "FOLLOWERS_ONLY");
      expect(isVisibilityAllowed(visibility, "PERSON_ON_PAGE", "LISTED")).toBe(true);
    }
    expect(isVisibilityAllowed("LISTED", "PERSON_ON_PAGE", "UNLISTED")).toBe(false);
    expect(isVisibilityAllowed("UNLISTED", "PERSON_ON_PAGE", "UNLISTED")).toBe(true);
  });

  test("a private profile may only be followers only, and an unknown value is not a visibility", () => {
    expect(allowedContentSetting("PUBLIC", "LISTED")).toBe("LISTED");
    expect(allowedContentSetting("PRIVATE", "UNLISTED")).toBe("FOLLOWERS_ONLY");
    expect(allowedContentSetting("PRIVATE", "LISTED")).toBe("FOLLOWERS_ONLY");
    expect(allowedContentSetting("PRIVATE", "FOLLOWERS_ONLY")).toBe("FOLLOWERS_ONLY");
    expect(allowedContentSetting("PUBLIC", "INVITE_ONLY")).toBe("FOLLOWERS_ONLY");
    expect(isContentVisibility("FOLLOWERS_ONLY")).toBe(true);
    expect(isContentVisibility("INVITE_ONLY")).toBe(true);
    expect(isContentVisibility("PRIVATE")).toBe(false);
  });

  test("invite-only is allowed on an event and is not a profile Content Visibility", () => {
    expect(isVisibilityAllowed("INVITE_ONLY", "PROFILE_ITSELF", "LISTED")).toBe(true);
    expect(isVisibilityAllowed("INVITE_ONLY", "PERSON_ON_PAGE", "LISTED")).toBe(true);
  });

  // Finding 2's decision (§5.1): anyone may make an invite-only event, a member on a
  // Followers-only page too, because Invite only reaches fewer people than the page does.
  test("a member may make an invite-only event on a Followers-only page", () => {
    expect(isVisibilityAllowed("INVITE_ONLY", "PERSON_ON_PAGE", "FOLLOWERS_ONLY")).toBe(true);
  });
});

describe("the visibility table", () => {
  const visibilities = Object.entries(CONTENT_VISIBILITY) as [ContentVisibility, (typeof CONTENT_VISIBILITY)[ContentVisibility]][];

  test("each visibility's audience is no wider than the one before it, so the order compares audiences", () => {
    const byOrder = [...visibilities].sort(([, a], [, b]) => a.order - b.order);
    for (let i = 1; i < byOrder.length; i++) {
      expect(
        AUDIENCE_ORDER.indexOf(byOrder[i][1].audience),
        `${byOrder[i][0]} reaches more people than ${byOrder[i - 1][0]}`,
      ).toBeGreaterThanOrEqual(AUDIENCE_ORDER.indexOf(byOrder[i - 1][1].audience));
    }
    expect(byOrder.at(-1)?.[0]).toBe("INVITE_ONLY");
  });

  test("Explore: Listed for everyone, Unlisted and Followers only for followers and members, never Invite only", () => {
    expect(Object.fromEntries(visibilities.map(([name, row]) => [name, row.explore]))).toEqual({
      LISTED: "EVERYONE",
      UNLISTED: "FOLLOWERS_AND_MEMBERS",
      FOLLOWERS_ONLY: "FOLLOWERS_AND_MEMBERS",
      INVITE_ONLY: null,
    });
  });

  test("the locked stub shows for exactly Followers only and Invite only", () => {
    expect(visibilities.filter(([, visibility]) => visibility.lockedStub).map(([name]) => name).sort()).toEqual(["FOLLOWERS_ONLY", "INVITE_ONLY"]);
  });

  test("who is speaking is posting-as, not a role", () => {
    expect(whoIsSpeaking({ pageId: "page", asPageId: null })).toBe("PERSON_ON_PAGE");
    expect(whoIsSpeaking({ pageId: "page", asPageId: "page" })).toBe("PROFILE_ITSELF");
    expect(whoIsSpeaking({ pageId: null, asPageId: null })).toBe("PROFILE_ITSELF");
  });

  test("a draft form sends the visibility its picker shows, and only for a top-level draft", () => {
    const memberDraft = { status: "DRAFT" as const, contentVisibility: "LISTED" as const, pageId: "page", asPageId: null };
    const followersPage = { contentSetting: "FOLLOWERS_ONLY" as const };
    expect(draftVisibilityField(memberDraft, undefined, followersPage)).toEqual({ contentVisibility: "FOLLOWERS_ONLY" });
    expect(draftVisibilityField(memberDraft, "UNLISTED", { contentSetting: "LISTED" })).toEqual({ contentVisibility: "UNLISTED" });
    expect(draftVisibilityField({ ...memberDraft, asPageId: "page" }, "LISTED", followersPage)).toEqual({ contentVisibility: "LISTED" });
    expect(draftVisibilityField({ ...memberDraft, status: "PUBLISHED" }, "UNLISTED", followersPage)).toEqual({});
    expect(draftVisibilityField({ ...memberDraft, parentPostId: "parent" }, "UNLISTED", followersPage)).toEqual({});
    expect(draftVisibilityField({ ...memberDraft, eventId: "event" }, "UNLISTED", followersPage)).toEqual({});
    expect(draftVisibilityField(memberDraft, "UNLISTED", null)).toEqual({});
  });
});

const stored = (profileVisibility: "PUBLIC" | "PRIVATE", contentVisibility: "LISTED" | "UNLISTED" | "FOLLOWERS_ONLY") =>
  ({ profileVisibility, contentVisibility }) as const;

// A private profile can't be Listed. Sending either visibility field is saved as the allowed
// Content Visibility, including a request that sends only Profile Visibility.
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

  test("a new profile starts public and listed", () => {
    expect(contentVisibilityToSave(NEW_PROFILE_VISIBILITY, {})).toBe("LISTED");
  });
});

describe("visibilityOption", () => {
  test("names the page and groups by audience", () => {
    expect(visibilityOption("FOLLOWERS_ONLY", { type: "PAGE", name: "Makers" })).toMatchObject({
      value: "FOLLOWERS_ONLY",
      label: CONTENT_VISIBILITY.FOLLOWERS_ONLY.label,
      group: "Private",
    });
    expect(visibilityOption("LISTED", { type: "USER", name: "Sam" }).group).toBe("Public");
  });
});

describe("isTopLevelDraft", () => {
  test("only a draft that is neither an update nor a reply", () => {
    expect(isTopLevelDraft({ status: "DRAFT", parentPostId: null, eventId: null })).toBe(true);
    expect(isTopLevelDraft({ status: "DRAFT", parentPostId: "p", eventId: null })).toBe(false);
    expect(isTopLevelDraft({ status: "DRAFT", parentPostId: null, eventId: "e" })).toBe(false);
    expect(isTopLevelDraft({ status: "PUBLISHED", parentPostId: null, eventId: null })).toBe(false);
  });
});
