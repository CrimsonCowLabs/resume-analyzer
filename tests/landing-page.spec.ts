import { BASE_PATH, expect, test } from "./support/test";

test.describe("landing page", { tag: "@image" }, () => {
  test("explains what Resume Analyzer does", async ({ page }) => {
    await page.goto(BASE_PATH);

    await expect(page).toHaveTitle(/Resume Analyzer/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    for (const part of ["Findings", "Extracted Text", "Parsed Profile"]) {
      await expect(page.getByRole("heading", { name: part })).toBeVisible();
    }
  });

  test("says how an upload is removed, and that nothing is unfinished", async ({
    page,
  }) => {
    await page.goto(BASE_PATH);

    const main = page.getByRole("main");
    await expect(main).toContainText("You can replace or delete your Resume");
    await expect(main).toContainText("90 days");
    await expect(main).not.toContainText("still building");
  });

  test("says it models a Generic ATS and not a named vendor", async ({
    page,
  }) => {
    await page.goto(BASE_PATH);

    await expect(
      page.getByRole("heading", { name: "A Generic ATS, not a named vendor" }),
    ).toBeVisible();
  });

  test("fits the width of a small phone", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(BASE_PATH);

    const { content, screen } = await page.evaluate(() => ({
      content: document.documentElement.scrollWidth,
      screen: window.innerWidth,
    }));
    // A page without a mobile viewport setting is laid out wider than 320.
    expect(screen).toBe(320);
    expect(content).toBeLessThanOrEqual(320);
  });
});
