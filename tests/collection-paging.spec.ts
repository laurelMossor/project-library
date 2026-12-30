/**
 * Collections page on the server: Previous / Next are links carrying a bookmark, the query lives in
 * the URL, and a filter change renders the collection again. These need a real router, which the
 * unit test mocks.
 *
 * Fixture: 30 Listed posts by sam, newer than anything seeded, so Explore and sam's profile both
 * run to a third page with only these on pages 1 and 2.
 */
import "./env";
import { test, expect, type Page } from "@playwright/test";
import { prisma } from "../src/lib/utils/server/prisma";
import { STORAGE_STATE, USERS } from "./helpers/auth";

const PREFIX = "Paging card";
const COUNT = 30;

/** The page label: "Page 2", with no total. */
const label = (page: Page, n: number) => page.getByText(`Page ${n}`, { exact: true });

async function cardTitles(page: Page): Promise<string[]> {
	return page.getByText(new RegExp(`^${PREFIX} \\d+$`)).allInnerTexts();
}

test.beforeAll(async () => {
	const sam = await prisma.user.findUniqueOrThrow({ where: { email: USERS.sam.email }, select: { id: true } });
	const now = Date.now();
	await prisma.post.createMany({
		data: Array.from({ length: COUNT }, (_, i) => ({
			userId: sam.id,
			title: `${PREFIX} ${i + 1}`,
			content: "A card for the paging spec",
			status: "PUBLISHED" as const,
			contentVisibility: "LISTED" as const,
			createdAt: new Date(now + (i + 1) * 1000),
		})),
	});
});

test.afterAll(async () => {
	await prisma.post.deleteMany({ where: { title: { startsWith: PREFIX } } });
});

test.describe("Explore pages", () => {
	test("Next goes to page 2 with other cards, and Back returns to page 1", async ({ page }) => {
		await page.goto("/explore");
		await expect(page.getByText(`${PREFIX} ${COUNT}`, { exact: true })).toBeVisible({ timeout: 20_000 });
		const first = await cardTitles(page);
		expect(first).toHaveLength(12);

		await page.getByRole("link", { name: "Next page" }).click();
		await page.waitForURL(/[?&]page=2&after=/);
		await expect(label(page, 2)).toBeVisible();
		await expect(page.getByText(`${PREFIX} ${COUNT}`, { exact: true })).toHaveCount(0);
		const second = await cardTitles(page);
		expect(second).toHaveLength(12);
		expect(second.filter((title) => first.includes(title))).toEqual([]);

		await page.goBack();
		await page.waitForURL((url) => !url.searchParams.has("page"));
		await expect(page.getByText(`${PREFIX} ${COUNT}`, { exact: true })).toBeVisible();
	});

	test("Previous comes back the way Next went, and page 1 is the plain Explore URL", async ({ page }) => {
		await page.goto("/explore");
		const next = page.getByRole("link", { name: "Next page" });
		await expect(next).toBeVisible({ timeout: 20_000 });
		await next.click();
		await expect(label(page, 2)).toBeVisible();
		const second = await cardTitles(page);
		await next.click();
		await page.waitForURL(/[?&]page=3&after=/);
		await expect(label(page, 3)).toBeVisible();

		const previous = page.getByRole("link", { name: "Previous page" });
		await previous.click();
		await page.waitForURL(/[?&]page=2&before=/);
		await expect(label(page, 2)).toBeVisible();
		expect(await cardTitles(page)).toEqual(second);

		await previous.click();
		await page.waitForURL((url) => url.pathname === "/explore" && url.search === "");
		await expect(label(page, 1)).toBeVisible();
		await expect(page.getByText(`${PREFIX} ${COUNT}`, { exact: true })).toBeVisible();
	});

	test("a filter change on page 2 goes back to page 1 with no bookmark, and the sort shows its new value at once", async ({ page }) => {
		await page.goto("/explore");
		const next = page.getByRole("link", { name: "Next page" });
		await expect(next).toBeVisible({ timeout: 20_000 });
		await next.click();
		await expect(label(page, 2)).toBeVisible();

		const sort = page.locator("select").first();
		await sort.selectOption("oldest");
		await expect(sort).toHaveValue("oldest");
		await page.waitForURL(/sort=oldest/);
		const params = new URL(page.url()).searchParams;
		expect(params.has("page")).toBe(false);
		expect(params.has("after")).toBe(false);
		await expect(label(page, 1)).toBeVisible();
		await expect(sort).toHaveValue("oldest");
		// Oldest first: the newest fixture card is no longer on page 1.
		await expect(page.getByText(`${PREFIX} ${COUNT}`, { exact: true })).toHaveCount(0);
	});
});

test.describe("profile pages", () => {
	test("Next keeps the collection in view instead of jumping to the top of the profile", async ({ page }) => {
		await page.goto(`/${USERS.sam.handle}`);
		const next = page.getByRole("link", { name: "Next page" });
		await expect(next).toBeVisible({ timeout: 20_000 });
		await next.scrollIntoViewIfNeeded();
		await next.click();
		await page.waitForURL(/[?&]page=2&after=/);
		await expect(label(page, 2)).toBeVisible();
		// The collection brings its own top into view, which sits below the profile header.
		await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
	});
});

test.describe("your own profile in edit mode", () => {
	test.use({ storageState: STORAGE_STATE.alice });

	test("a filter change keeps edit mode and an unsaved edit", async ({ page }) => {
		await page.goto(`/${USERS.alice.handle}?edit=true`);
		const headlineField = page.getByRole("button", { name: /Quilter & Textile Artist/i });
		await expect(headlineField).toBeVisible({ timeout: 20_000 });
		await headlineField.click();
		await page.getByPlaceholder("Add a headline").fill("Unsaved headline from the paging spec");
		await page.keyboard.press("Escape");
		await expect(page.getByText(/unsaved change/)).toBeVisible();

		await page.getByRole("button", { name: "List" }).click();
		await page.waitForURL(/view=list/);
		expect(new URL(page.url()).searchParams.get("edit")).toBe("true");
		await expect(page.getByText(/unsaved change/)).toBeVisible();
		await expect(page.getByText("Unsaved headline from the paging spec")).toBeVisible();

		await page.getByRole("button", { name: "Cancel" }).click();
		await expect(page.getByText(/unsaved change/)).not.toBeVisible();
	});
});
