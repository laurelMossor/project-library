/**
 * The shared-style templates still render their copy and links after moving their text, muted
 * and link styles onto Layout's. EventEmail has its own suite (event-email.test.ts).
 */
import { describe, test, expect } from "vitest";
import { render } from "@react-email/components";
import { ActionEmail } from "@/lib/utils/server/email/templates/ActionEmail";
import { AnnouncementEmail } from "@/lib/utils/server/email/templates/AnnouncementEmail";
import { LetterEmail } from "@/lib/utils/server/email/templates/LetterEmail";

describe("email templates", () => {
	test("ActionEmail: title, intro, button and the fallback link", async () => {
		const html = await render(ActionEmail({
			preview: "Reset", title: "Reset your password", intro: "Someone asked to reset it.",
			buttonLabel: "Choose a new password", url: "https://example.test/reset?t=1",
			expiryNote: "This link expires in an hour.", footnote: "Didn't ask? Ignore this.",
		}));
		expect(html).toContain("Reset your password");
		expect(html).toContain("Someone asked to reset it.");
		expect(html).toContain("Choose a new password");
		expect(html).toContain("https://example.test/reset?t=1");
		expect(html).toContain("This link expires in an hour.");
	});

	test("AnnouncementEmail: every paragraph and the site link", async () => {
		const html = await render(AnnouncementEmail({
			title: "Open beta", paragraphs: ["First thing.", "Second thing."], siteUrl: "https://example.test",
		}));
		expect(html).toContain("Open beta");
		expect(html).toContain("First thing.");
		expect(html).toContain("Second thing.");
		expect(html).toContain("https://example.test");
	});

	test("LetterEmail: paragraphs, the quote and the link", async () => {
		const html = await render(LetterEmail({
			preview: "You're invited", paragraphs: ["Come join us."],
			quote: { attribution: "Alice wrote", text: "Bring snacks" },
			url: "https://example.test/invite/abc", expiryNote: "Good for a week.",
		}));
		expect(html).toContain("Come join us.");
		expect(html).toContain("Bring snacks");
		expect(html).toContain("https://example.test/invite/abc");
		expect(html).toContain("Good for a week.");
	});
});
