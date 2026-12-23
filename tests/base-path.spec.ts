import type { Page } from "@playwright/test";
import { BASE_PATH, expect, test } from "./support/test";

/** Opens a page and returns what it loaded, and any requests that failed. */
async function visit(page: Page, path: string) {
  const loaded: { url: string; status: number }[] = [];
  page.on("response", (response) =>
    loaded.push({ url: response.url(), status: response.status() }),
  );
  const failed: string[] = [];
  page.on("requestfailed", (request) => failed.push(request.url()));
  await page.goto(path, { waitUntil: "networkidle" });
  return { loaded, failed };
}

function isUnderBasePath(url: string, origin: string) {
  const { origin: urlOrigin, pathname } = new URL(url);
  return (
    urlOrigin === origin &&
    (pathname === BASE_PATH || pathname.startsWith(`${BASE_PATH}/`))
  );
}

test.describe("base path", { tag: "@image" }, () => {
  for (const [name, path, status] of [
    ["the landing page", BASE_PATH, 200],
    ["the Sample Analysis", `${BASE_PATH}/sample`, 200],
    ["the privacy page", `${BASE_PATH}/privacy`, 200],
    ["the sign-in page", `${BASE_PATH}/sign-in`, 200],
    ["the magic link page", `${BASE_PATH}/sign-in/link`, 200],
    ["an unknown page", `${BASE_PATH}/no-such-page`, 404],
  ] as const) {
    test(`${name} requests nothing outside it`, async ({ page, appOrigin }) => {
      const { loaded, failed } = await visit(page, path);

      expect(failed).toEqual([]);
      expect(loaded[0]).toEqual({ url: appOrigin + path, status });
      const assets = loaded.slice(1);
      expect(assets.some(({ url }) => url.includes(".css"))).toBe(true);
      expect(assets.some(({ url }) => url.includes(".js"))).toBe(true);
      expect(assets.filter((asset) => asset.status !== 200)).toEqual([]);
      expect(
        loaded.filter(({ url }) => !isUnderBasePath(url, appOrigin)),
      ).toEqual([]);
    });
  }

  test("the icon is served from it", async ({ page, appOrigin }) => {
    await page.goto(BASE_PATH);

    const icon = await page
      .locator('link[rel="icon"]')
      .evaluate((link: HTMLLinkElement) => link.href);
    expect(isUnderBasePath(icon, appOrigin)).toBe(true);
    expect((await page.request.get(icon)).status()).toBe(200);
  });

  test("an unknown page links back to the landing page", async ({ page }) => {
    await page.goto(`${BASE_PATH}/no-such-page`);
    await page.getByRole("link", { name: "Go to the home page" }).click();

    await expect(page).toHaveURL(BASE_PATH);
    await expect(
      page.getByRole("heading", { name: "Findings" }),
    ).toBeVisible();
  });

  test("nothing is served outside it", async ({ request }) => {
    expect((await request.get("/")).status()).toBe(404);
  });
});
