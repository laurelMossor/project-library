/**
 * Visibility spec — verifies the two-field model across key surfaces.
 *
 * Model: profileVisibility {PUBLIC, PRIVATE} governs the profile page (PRIVATE = an
 * identity-only stub + request affordance, discoverable in search). contentVisibility
 * {LISTED, UNLISTED, FOLLOWERS_ONLY} governs where a profile's posts surface.
 *
 * Seed fixtures:
 *   - secret-workshop      (profileVisibility PRIVATE, contentVisibility FOLLOWERS_ONLY; creator sam, follower alice)
 *   - unlisted-zine        (profileVisibility PUBLIC,  contentVisibility UNLISTED; creator alice)
 *   - private-pat.example  (profileVisibility PRIVATE, contentVisibility FOLLOWERS_ONLY; follower alice)
 *   - portland-makers-guild (PUBLIC + LISTED)
 *
 * Determinism: gated content surfaces are asserted positively (the stub notice, or the
 * private content's absence), and search waits for the debounced result/empty state.
 */

import { test, expect, type Page } from "@playwright/test";
import { STORAGE_STATE } from "./helpers/auth";
import { startDraft, CONTENT, expectPublished, openAdvancedOptions } from "./helpers/content";
import { draftAudience } from "../src/lib/utils/content-identity";
import { switchToPage, switchToPersonal } from "./helpers/profile";

const SEARCH_BOX = "Search by name or handle...";

async function search(page: Page, query: string) {
  await page.goto("/search");
  await page.getByPlaceholder(SEARCH_BOX).fill(query);
}

// ── PRIVATE profile (page) — discoverable stub, gated content ─────────────────
test.describe("PRIVATE page", () => {
  test("anonymous viewer sees the identity-only locked stub (not a 404, no leaked details)", async ({ page }) => {
    await page.goto("/secret-workshop");
    // Discoverable: identity + request affordance are shown to everyone, incl. anon.
    await expect(page.getByText("This profile is private")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("heading", { name: "Secret Workshop", exact: true })).toBeVisible();
    // Identity-only: headline/bio and private content must NOT leak in the stub.
    await expect(page.getByText("A private space for close collaborators")).not.toBeVisible();
    await expect(page.getByText("Private post")).not.toBeVisible();
  });

  test("appears in anonymous search results (discoverable as a stub)", async ({ page }) => {
    await search(page, "secret");
    await expect(page.getByRole("link", { name: /Secret Workshop/i }).first()).toBeVisible({ timeout: 8_000 });
  });

  test("its PRIVATE content does NOT appear in the explore feed", async ({ page }) => {
    await page.goto("/explore");
    await expect(page.getByRole("heading", { name: "Explore", level: 1 })).toBeVisible();
    await expect(page.getByText("Private post")).not.toBeVisible();
  });

  test.describe("follower (alice)", () => {
    test.use({ storageState: STORAGE_STATE.alice });
    test("can view the private page fully", async ({ page }) => {
      await page.goto("/secret-workshop");
      await expect(page.getByRole("heading", { name: "Secret Workshop", exact: true })).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText("This profile is private")).not.toBeVisible();
    });
  });

  test.describe("owner (sam)", () => {
    test.use({ storageState: STORAGE_STATE.sam });
    test("can view their own private page", async ({ page }) => {
      await page.goto("/secret-workshop");
      await expect(page.getByRole("heading", { name: "Secret Workshop", exact: true })).toBeVisible({ timeout: 20_000 });
    });
  });
});

// ── PUBLIC profile with UNLISTED content ──────────────────────────────────────
test.describe("PUBLIC profile, UNLISTED content", () => {
  test("anonymous viewer sees the full profile and its UNLISTED posts by link", async ({ page }) => {
    await page.goto("/unlisted-zine");
    await expect(page.getByRole("heading", { name: "Unlisted Zine", exact: true })).toBeVisible({ timeout: 20_000 });
    // UNLISTED content is visible ON the profile (just not in feeds).
    await expect(page.getByText("Unlisted post")).toBeVisible();
  });

  test("appears in search (the profile is PUBLIC/discoverable)", async ({ page }) => {
    await search(page, "unlisted");
    await expect(page.getByRole("link", { name: /Unlisted Zine/i }).first()).toBeVisible({ timeout: 8_000 });
  });

  test("its UNLISTED content does NOT appear in the explore feed", async ({ page }) => {
    await page.goto("/explore");
    await expect(page.getByRole("heading", { name: "Explore", level: 1 })).toBeVisible();
    await expect(page.getByText("Unlisted post")).not.toBeVisible();
  });

  test.describe("owner (alice)", () => {
    test.use({ storageState: STORAGE_STATE.alice });

    test("her own UNLISTED post is on the page and on her Explore", async ({ page }) => {
      await page.goto("/explore");
      await expect(page.getByRole("heading", { name: "Explore", level: 1 })).toBeVisible();
      await expect(page.getByText("Unlisted post")).toBeVisible({ timeout: 20_000 });

      await page.goto("/unlisted-zine");
      await expect(page.getByRole("heading", { name: "Unlisted Zine", exact: true })).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText("Unlisted post")).toBeVisible();
    });
  });
});

// ── PRIVATE profile (user) ────────────────────────────────────────────────────
test.describe("PRIVATE user", () => {
  test("anonymous viewer sees the identity-only stub (discoverable, not a 404)", async ({ page }) => {
    await page.goto("/private-pat.example");
    await expect(page.getByText("This profile is private")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("heading", { name: "Pat Private", exact: true })).toBeVisible();
    // No headline/private content leaks in the stub.
    await expect(page.getByText("A private maker")).not.toBeVisible();
    await expect(page.getByText("Private update")).not.toBeVisible();
  });

  test("appears in anonymous search results (as a stub)", async ({ page }) => {
    await search(page, "Pat Private");
    await expect(page.getByRole("link", { name: /Pat Private/i }).first()).toBeVisible({ timeout: 8_000 });
  });

  test.describe("logged-in non-follower (sam)", () => {
    test.use({ storageState: STORAGE_STATE.sam });
    test("sees the locked preview stub, not the private content", async ({ page }) => {
      await page.goto("/private-pat.example");
      await expect(page.getByText("This profile is private")).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText("Private update")).not.toBeVisible();
    });
  });

  test.describe("follower (alice)", () => {
    test.use({ storageState: STORAGE_STATE.alice });
    test("can view the private profile AND its private posts", async ({ page }) => {
      await page.goto("/private-pat.example");
      await expect(page.getByRole("heading", { name: "Pat Private", exact: true })).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText("Private update")).toBeVisible();
    });
  });
});

// ── PUBLIC page (smoke check) ───────────────────────────────────────────────
test.describe("PUBLIC page", () => {
  test("anonymous viewer can access it", async ({ page }) => {
    await page.goto("/portland-makers-guild");
    await expect(page.getByRole("heading", { name: "Portland Makers Guild", exact: true })).toBeVisible({ timeout: 20_000 });
  });

  test("appears in search results", async ({ page }) => {
    await search(page, "portland");
    await expect(page.getByText("Portland Makers Guild")).toBeVisible({ timeout: 8_000 });
  });
});

async function fillDraft(page: Page, kind: "post" | "event", title: string) {
  const cfg = CONTENT[kind];
  await page.getByRole("button", { name: cfg.title.label }).first().click();
  await page.getByPlaceholder(cfg.title.placeholder).fill(title);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: cfg.body.label }).first().click();
  await page.getByPlaceholder(cfg.body.placeholder).fill("Written by the visibility walkthrough.");
  await page.keyboard.press("Escape");
}

async function chooseVisibility(page: Page, next: RegExp) {
  await openAdvancedOptions(page);
  await page.getByText("Who can see this", { exact: true }).locator("xpath=../..").getByRole("button").click();
  await page.getByRole("radio", { name: next }).click();
}

function postingAs(page: Page) {
  return page.getByText("Posting as", { exact: true }).locator("xpath=../..").getByRole("button", { name: /@/ });
}

test.describe("a draft's visibility", () => {
  test.describe("sam publishes one followers-only post", () => {
    test.use({ storageState: STORAGE_STATE.sam });
    test("an unauthed visitor cannot open it or find it on Explore; it's on sam's own Explore", async ({ page, browser }) => {
      const title = "Sam followers only walkthrough";
      await startDraft(page, "post");
      await chooseVisibility(page, /Followers only/);
      await fillDraft(page, "post", title);
      await page.getByRole("button", { name: "Save and publish" }).click();
      await expectPublished(page);
      const url = page.url();

      await page.goto("/explore");
      await expect(page.getByRole("heading", { name: "Explore", level: 1 })).toBeVisible();
      await expect(page.getByText(title)).toBeVisible({ timeout: 20_000 });

      const anon = await browser.newContext({ storageState: { cookies: [], origins: [] } });
      const anonPage = await anon.newPage();
      await anonPage.goto("/explore");
      await expect(anonPage.getByRole("heading", { name: "Explore", level: 1 })).toBeVisible({ timeout: 20_000 });
      await expect(anonPage.getByText(title)).not.toBeVisible();
      await anonPage.goto(url);
      await expect(anonPage.getByRole("heading", { name: "Page not found" })).toBeVisible({ timeout: 20_000 });
      await expect(anonPage.getByText(title)).not.toBeVisible();
      await anon.close();

      await page.goto(url);
      await page.getByRole("button", { name: "Delete Post" }).click();
      await page.getByRole("button", { name: "Delete" }).click();
    });
  });

  test.describe("posting as a followers-only page, then as yourself", () => {
    test.use({ storageState: STORAGE_STATE.sam });
    test("a listed draft posted as the page becomes followers only", async ({ page }) => {
      await startDraft(page, "post");
      await postingAs(page).click();
      await page.getByRole("option", { name: /Secret Workshop/ }).click();
      await expect(page.getByText("Draft — admins and editors of Secret Workshop can see this")).toBeVisible({ timeout: 15_000 });

      await chooseVisibility(page, /^Listed/);
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByText(/unsaved change/)).not.toBeVisible({ timeout: 15_000 });

      await postingAs(page).click();
      await page.getByRole("option", { name: /Sam Example/ }).click();
      await openAdvancedOptions(page);
      await expect(page.getByText("Who can see this", { exact: true }).locator("xpath=../..").getByRole("button")).toHaveText(/Followers only/, { timeout: 15_000 });

      await page.getByRole("button", { name: "Delete Post" }).click();
      await page.getByRole("button", { name: "Delete" }).click();
    });
  });

  test.describe("a page can host a listed event while followers only", () => {
    test.use({ storageState: STORAGE_STATE.alice });
    test("Portland Makers Guild publishes a listed event, then the setting is put back", async ({ page, browser }) => {
      const title = "Guild listed while followers only";
      try {
        // Start on Events: deleting the event returns to whichever collection this tab last showed.
        await page.goto("/events");
        await switchToPage(page, "Portland Makers Guild", "admin");
        await expect(page.locator('button[aria-label="Profile menu"]')).toContainText("Portland Makers Guild");
        await page.goto("/settings/profile");
        await page.getByRole("radio", { name: /followers and members of Portland Makers Guild, and on Portland Makers Guild\. Only they can open it/ }).click();
        await page.getByRole("button", { name: "Save", exact: true }).click();
        await expect(page.getByText(/unsaved change/)).not.toBeVisible({ timeout: 15_000 });

        await page.goto("/events/new");
        await page.waitForURL(/\/events\/[^/]+$/, { timeout: 15_000 });
        await expect(page.getByText(draftAudience("event", "Portland Makers Guild"))).toBeVisible();
        await chooseVisibility(page, /^Listed/);
        await fillDraft(page, "event", title);
        await page.getByRole("button", { name: "Save and publish" }).click();
        await expectPublished(page);
        const url = page.url();

        const anon = await browser.newContext({ storageState: { cookies: [], origins: [] } });
        const anonPage = await anon.newPage();
        await anonPage.goto(url);
        await expect(anonPage.getByRole("heading", { name: title })).toBeVisible({ timeout: 15_000 });
        await anon.close();

        await page.getByRole("button", { name: "Delete Event" }).click();
        await page.getByRole("button", { name: "Delete" }).click();
        await page.waitForURL(CONTENT.event.collectionUrl);
      } finally {
        await page.goto("/explore");
        await switchToPage(page, "Portland Makers Guild", "admin");
        await page.goto("/settings/profile");
        const listed = page.getByRole("radio", { name: /Anyone\. Shows on Explore and Portland Makers Guild/ });
        if (!(await listed.isChecked())) {
          await listed.click();
          await page.getByRole("button", { name: "Save", exact: true }).click();
          await expect(page.getByText(/unsaved change/)).not.toBeVisible({ timeout: 15_000 });
        }
        await switchToPersonal(page);
      }
    });
  });

  test.describe("an unlisted event on a private page", () => {
    test.use({ storageState: STORAGE_STATE.sam });
    test("opens with no account, and its page is the locked profile", async ({ page, browser }) => {
      const title = "Secret Workshop unlisted event";
      await startDraft(page, "event");
      await postingAs(page).click();
      await page.getByRole("option", { name: /Secret Workshop/ }).click();
      await expect(page.getByText(draftAudience("event", "Secret Workshop"))).toBeVisible({ timeout: 15_000 });
      await chooseVisibility(page, /^Unlisted/);
      await fillDraft(page, "event", title);
      await page.getByRole("button", { name: "Save and publish" }).click();
      await expectPublished(page);
      const url = page.url();

      const anon = await browser.newContext({ storageState: { cookies: [], origins: [] } });
      const anonPage = await anon.newPage();
      await anonPage.goto(url);
      await expect(anonPage.getByRole("heading", { name: title })).toBeVisible({ timeout: 15_000 });
      await anonPage.getByRole("link", { name: /Secret Workshop/ }).first().click();
      await expect(anonPage.getByText("This profile is private")).toBeVisible({ timeout: 15_000 });
      await anon.close();

      await page.getByRole("button", { name: "Delete Event" }).click();
      await page.getByRole("button", { name: "Delete" }).click();
    });
  });
});
