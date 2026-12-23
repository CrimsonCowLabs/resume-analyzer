import type { Page } from "@playwright/test";
import { BASE_PATH, expect, test } from "./support/test";

const PRIVACY = `${BASE_PATH}/privacy`;

/** The part of the page under a heading. */
const section = (page: Page, name: string) => page.getByRole("region", { name });

test.describe("privacy page", { tag: "@image" }, () => {
  test("is linked from the landing page", async ({ page }) => {
    await page.goto(BASE_PATH);
    await page.getByRole("link", { name: "Privacy" }).click();

    await expect(page).toHaveURL(PRIVACY);
    await expect(page).toHaveTitle("Privacy | Resume Analyzer");
    await expect(
      page.getByRole("heading", { level: 1, name: "Privacy" }),
    ).toBeVisible();
  });

  test("is offered on the sign-in page before the email address, by keyboard", async ({
    page,
  }) => {
    await page.goto(`${BASE_PATH}/sign-in`);
    const link = page
      .getByRole("main")
      .getByRole("link", { name: "what we store and who could see it" });
    await link.focus();
    await page.keyboard.press("Tab");
    await expect(page.getByLabel("Email address")).toBeFocused();

    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(PRIVACY);
  });

  test("says what is stored", async ({ page }) => {
    await page.goto(PRIVACY);

    const stored = section(page, "What we store");
    for (const item of [
      "Your email address",
      "Your passkeys",
      "One Resume",
      "Its Analysis",
      "When you joined and signed in",
    ]) {
      await expect(
        stored.getByRole("listitem").filter({ hasText: item }),
      ).toBeVisible();
    }
    await expect(stored).toContainText("analysed on our server");
    await expect(stored).toContainText("uploads by account");
    await expect(stored).toContainText("lasts 5 minutes");
    await expect(stored).toContainText("Deleting your account doesn’t remove these codes");
  });

  test("says who could see it", async ({ page }) => {
    await page.goto(PRIVACY);

    const who = section(page, "Who could see it").getByRole("listitem");
    await expect(who.filter({ hasText: "runs this site" })).toContainText(
      "could technically open stored PDFs",
    );
    await expect(who.filter({ hasText: "Cloudflare" })).toContainText(
      "passes through",
    );
    await expect(who.filter({ hasText: "Resend" })).toContainText(
      "your email address",
    );
  });

  test("says there is no tracking and no AI service", async ({ page }) => {
    await page.goto(PRIVACY);

    const notDone = section(page, "What we don’t do");
    await expect(notDone).toContainText("no analytics or tracking");
    await expect(notDone).toContainText("No Resume is sent to an AI service");
  });

  test("explains deletion, the 90-day cleanup and backups", async ({ page }) => {
    await page.goto(PRIVACY);

    const removal = section(page, "How to remove it");
    for (const name of [
      "Delete your Resume",
      "Remove a passkey",
      "Delete your account",
      "What deleting can’t reach",
      "If you stop signing in",
      "Backups",
    ]) {
      await expect(removal.getByRole("heading", { name })).toBeVisible();
    }
    await expect(removal).toContainText("90 days after your last sign-in");
    await expect(removal).toContainText("7 days before");
    await expect(removal).toContainText("leave out Resumes");
  });

  test("says what isn't ready yet", async ({ page }) => {
    await page.goto(PRIVACY);

    const notice = page.getByText("We’re still building it");
    await expect(notice).toContainText("90-day cleanup");
    await expect(notice).not.toContainText("delete your");
  });

  test("fits the width of a small phone", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(PRIVACY);

    const { content, screen } = await page.evaluate(() => ({
      content: document.documentElement.scrollWidth,
      screen: window.innerWidth,
    }));
    // A page without a mobile viewport setting is laid out wider than 320.
    expect(screen).toBe(320);
    expect(content).toBeLessThanOrEqual(320);
  });
});
