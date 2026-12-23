import { readFileSync } from "node:fs";
import { chmod, copyFile, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Browser, Page } from "@playwright/test";
import { foundInData } from "./support/data-files";
import { signIn } from "./support/sign-in";
import {
  BASE_PATH,
  expect,
  startApp,
  test as base,
  type RunningApp,
} from "./support/test";
import { expectResume, fixture, post, upload } from "./support/upload";

const RESUME = `${BASE_PATH}/resume`;
/** Stands for whatever older rules made of a Resume. */
const OLD_TEXT = "What the older rules read";

/** Gives each test an app of its own, because they change its data. */
const test = base.extend<{ settings: Record<string, string>; app: RunningApp }>({
  settings: [{}, { option: true }],
  app: async ({ settings }, use) => {
    const app = await startApp(settings);
    await use(app);
    await app.stop();
  },
});

const resumesDir = (app: RunningApp) => path.join(app.dataDir, "resumes");

/** Signs a User in and uploads their Resume. Returns the directory it is in. */
async function withResume(
  page: Page,
  app: RunningApp,
  { email = "jo@example.com", pdf = "several-problems" } = {},
) {
  const before = await readdir(resumesDir(app));
  await signIn(page, app, email);
  await upload(page, fixture(pdf));
  await expect(
    page.getByRole("heading", { level: 1, name: "Your Resume", exact: true }),
  ).toBeVisible();
  const [id] = (await readdir(resumesDir(app))).filter((name) => !before.includes(name));
  return path.join(resumesDir(app), id!);
}

const readSaved = async (directory: string) =>
  JSON.parse(await readFile(path.join(directory, "analysis.json"), "utf8"));

/**
 * Makes a saved Analysis one that other rules made, `versions` away from these,
 * and which can be told apart. `pdf` takes the place of the stored one.
 */
async function madeByOtherRules(directory: string, versions = -1, pdf?: string) {
  const analysis = await readSaved(directory);
  const other = {
    ...analysis,
    rulesVersion: analysis.rulesVersion + versions,
    extractedText: OLD_TEXT,
  };
  await writeFile(path.join(directory, "analysis.json"), JSON.stringify(other));
  if (pdf) await copyFile(fixture(pdf), path.join(directory, "resume.pdf"));
  return { current: analysis, other };
}

/** Holds the page's requests for a new Analysis back until `release` is called. */
async function holdRefresh(page: Page) {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/resume/refresh?*", async (route) => {
    await held;
    await route.continue();
  });
  return release;
}

function countRefreshes(page: Page) {
  const counted = { count: 0 };
  page.on("request", (request) => {
    if (request.url().includes("/resume/refresh")) counted.count++;
  });
  return counted;
}

async function newPage(browser: Browser) {
  return (await browser.newContext()).newPage();
}

const progress = (page: Page) => page.getByRole("status").filter({ hasText: "rules" });
const expectRunning = (page: Page) =>
  expect(progress(page)).toContainText("we’re analysing your Resume again");
const expectDone = (page: Page) =>
  expect(progress(page)).toHaveText("Your Analysis is now up to date with our latest rules.");
const outOfDate = (page: Page) => page.getByText("This Analysis may be out of date.");

test("an Analysis made by older rules is made again when it is opened", async ({
  page,
  app,
}) => {
  const directory = await withResume(page, app);
  const { current } = await madeByOtherRules(directory);
  const release = await holdRefresh(page);
  await page.reload();
  await expectRunning(page);

  // The old one can be read in the meantime.
  await expectResume(page, OLD_TEXT);
  await expect(page.getByRole("img", { name: "Page 1 of" })).toBeVisible();
  await page.evaluate(() => scrollTo(0, 120));
  release();

  // The new one takes its place, and leaves the User where they were.
  await expectDone(page);
  await expect(page.getByRole("tabpanel")).toContainText("Warehouse Lead");
  await expect(page.getByText(OLD_TEXT)).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Extracted Text" })).toBeFocused();
  expect(await page.evaluate(() => scrollY)).toBe(120);
  expect(await readSaved(directory)).toEqual(current);
  expect(await foundInData(app.dataDir, [OLD_TEXT])).toEqual([]);

  // From then on it is a current one.
  const refreshes = countRefreshes(page);
  await page.reload();
  await expect(page.getByRole("tab", { name: "Findings (5)" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expect(page.getByText(/our (latest )?rules/i)).toHaveCount(0);
  expect(refreshes.count).toBe(0);
});

for (const [name, versions] of [
  ["the current rules", 0],
  // As after going back to an earlier version of the app.
  ["newer rules", 1],
] as const) {
  test(`an Analysis made by ${name} isn't made again`, async ({ page, app }) => {
    const directory = await withResume(page, app);
    const { other } = await madeByOtherRules(directory, versions);
    const refreshes = countRefreshes(page);
    await page.reload();
    await expectResume(page, OLD_TEXT);
    await page.waitForLoadState("networkidle");
    expect(refreshes.count).toBe(0);
    await expect(page.getByText(/our (latest )?rules/i)).toHaveCount(0);

    // Asking for it anyway changes nothing.
    const answer = await page.request.post(
      `${app.origin}${RESUME}/refresh?resume=${path.basename(directory)}`,
      { headers: { origin: app.origin } },
    );
    expect(await answer.json()).toEqual({ result: "current" });
    expect(await readSaved(directory)).toEqual(other);
  });
}

test("a Finding that is gone gives its focus to the new Findings", async ({
  page,
  app,
}) => {
  const directory = await withResume(page, app, { pdf: "clean-resume" });
  await madeByOtherRules(directory);
  const file = path.join(directory, "analysis.json");
  const old = JSON.parse(await readFile(file, "utf8"));
  const finding = {
    type: "no-phone",
    severity: "warning",
    title: "An old Finding",
    evidence: "None.",
    likelyCause: "None.",
    fix: "None.",
    location: { page: 1 },
  };
  await writeFile(file, JSON.stringify({ ...old, findings: [finding] }));
  const release = await holdRefresh(page);
  await page.reload();
  await expectRunning(page);
  await page.getByRole("button", { name: /Highlight in the PDF/ }).click();
  await expect(page.getByTestId("highlight")).toBeVisible();

  release();
  await expectDone(page);
  await expect(page.getByRole("heading", { name: "No problems found" })).toBeVisible();
  await expect(page.getByTestId("highlight")).toHaveCount(0);
  await expect(page.getByRole("tabpanel")).toBeFocused();
});

test("a failed run keeps the old Analysis, says so, and isn't repeated for ever", async ({
  page,
  app,
}) => {
  test.setTimeout(120_000);
  const directory = await withResume(page, app);
  const { other } = await madeByOtherRules(directory, -1, "crashes-parser");
  const refreshes = countRefreshes(page);

  for (let visit = 1; visit <= 3; visit++) {
    await page.reload();
    await expect(outOfDate(page)).toBeVisible({ timeout: 25_000 });
    await expect(page.getByRole("status").filter({ hasText: "rules" })).toBeVisible();
    await expectResume(page, OLD_TEXT);
    expect(refreshes.count).toBe(visit);
  }
  await page.reload();
  await expect(outOfDate(page)).toBeVisible();
  await expectResume(page, OLD_TEXT);
  await page.waitForLoadState("networkidle");
  expect(refreshes.count).toBe(3);
  expect(await readSaved(directory)).toEqual(other);
  expect(app.logs().match(/An analysis gave no usable result/g)).toHaveLength(3);
  for (const secret of [OLD_TEXT, "jo@", path.basename(directory)]) {
    expect(app.logs()).not.toContain(secret);
  }

  // Newer rules get their own chances.
  await writeFile(
    path.join(directory, "tries.json"),
    JSON.stringify({ rulesVersion: other.rulesVersion, count: 3 }),
  );
  await copyFile(fixture("clean-resume"), path.join(directory, "resume.pdf"));
  await page.reload();
  await expectDone(page);
  await expectResume(page, "Jo Sample");
});

test("a PDF that the rules now reject keeps its old Analysis, and is tried once", async ({
  page,
  app,
}) => {
  const directory = await withResume(page, app);
  await madeByOtherRules(directory, -1, "eleven-pages");
  const refreshes = countRefreshes(page);
  for (let visit = 0; visit < 2; visit++) {
    await page.reload();
    await expect(outOfDate(page)).toBeVisible();
    await expectResume(page, OLD_TEXT);
  }
  await page.waitForLoadState("networkidle");
  expect(refreshes.count).toBe(1);
});

test("a new Analysis that can't be saved leaves the old one whole", async ({
  page,
  app,
}) => {
  const directory = await withResume(page, app);
  const { other } = await madeByOtherRules(directory);
  await chmod(directory, 0o500);
  await page.reload();
  await expect(outOfDate(page)).toBeVisible();
  await expectResume(page, OLD_TEXT);
  expect(await readSaved(directory)).toEqual(other);
  expect(app.logs()).toContain("could not be made again (EACCES)");
  await chmod(directory, 0o700);
  await page.reload();
  await expectDone(page);
});

test("opening it twice at once makes it again once, for both", async ({
  page,
  app,
  browser,
}) => {
  const directory = await withResume(page, app);
  const device = await newPage(browser);
  await signIn(device, app, "jo@example.com");
  await madeByOtherRules(directory, -1, "crashes-parser");
  const tabs = [page, device];
  const open = async () => {
    const releases = await Promise.all(tabs.map(holdRefresh));
    await Promise.all(tabs.map((tab) => tab.goto(app.origin + RESUME)));
    await Promise.all(tabs.map(expectRunning));
    releases.forEach((release) => release());
  };

  // One that fails says so in the log, so the log tells how many there were.
  await open();
  for (const tab of tabs) await expect(outOfDate(tab)).toBeVisible({ timeout: 25_000 });
  expect(app.logs().match(/An analysis gave no usable result/g)).toHaveLength(1);

  await copyFile(fixture("clean-resume"), path.join(directory, "resume.pdf"));
  await open();
  for (const tab of tabs) {
    await expectDone(tab);
    await expectResume(tab, "Jo Sample");
  }
});

test("many Users returning at once see their old Analysis until it is their turn", async ({
  page,
  app,
  browser,
}) => {
  test.setTimeout(90_000);
  const second = await newPage(browser);
  const uploading = await newPage(browser);
  const stalled = await withResume(page, app);
  const waiting = await withResume(second, app, { email: "sam@example.com" });
  await signIn(uploading, app, "kim@example.com");
  await madeByOtherRules(stalled, -1, "stalls-parser");
  await madeByOtherRules(waiting);

  await page.reload();
  await expectRunning(page);
  await expect.poll(() => readdir(stalled)).toContain("tries.json");
  await second.reload();
  await expect(progress(second)).toContainText("we’re too busy to analyse your Resume again");
  await expectResume(second, OLD_TEXT);

  // There is still a place for an upload.
  await upload(uploading, fixture("clean-resume"));
  await expectResume(uploading, "Jo Sample");

  // Its turn comes without loading the page again.
  await page.getByRole("button", { name: "Delete Resume" }).click();
  await page.getByRole("button", { name: "Delete permanently" }).click();
  await expect(page.getByRole("heading", { name: "Your Resume is deleted" })).toBeVisible();
  await expect(progress(second)).toHaveText(/now up to date/, { timeout: 25_000 });
  await expect(second.getByText(OLD_TEXT)).toHaveCount(0);
});

test.describe("while it is being made again", () => {
  /** Opens a Resume whose new Analysis never finishes by itself. */
  async function openStalled(page: Page, app: RunningApp) {
    const directory = await withResume(page, app, { pdf: "clean-resume" });
    await madeByOtherRules(directory, -1, "stalls-parser");
    await page.reload();
    await expectRunning(page);
    await expect.poll(() => readdir(directory)).toContain("tries.json");
    return directory;
  }

  test("deleting the Resume stops it and leaves nothing", async ({ page, app }) => {
    const directory = await openStalled(page, app);
    const other = await page.context().newPage();
    await other.goto(app.origin + RESUME);
    await other.getByRole("button", { name: "Delete Resume" }).click();
    await other.getByRole("button", { name: "Delete permanently" }).click();
    await expect(
      other.getByRole("heading", { name: "Your Resume is deleted" }),
    ).toBeVisible();
    await expect(page.getByText("We stopped updating this Analysis")).toBeVisible();
    expect(await readdir(resumesDir(app))).toEqual([]);
    expect(
      await foundInData(app.dataDir, [OLD_TEXT, "Jo Sample", path.basename(directory)]),
    ).toEqual([]);

    await page.getByRole("link", { name: "See what you have now" }).click();
    await expect(page.getByRole("heading", { name: "Upload your Resume" })).toBeVisible();
    // Its place is free long before the 30 seconds an analysis can take.
    await upload(page, fixture("ten-pages"));
    await expectResume(page, "Page 10");
  });

  test("deleting the account stops it and leaves nothing", async ({ page, app }) => {
    const directory = await openStalled(page, app);
    const other = await page.context().newPage();
    await other.goto(`${app.origin}${BASE_PATH}/settings`);
    await other.getByRole("button", { name: "Delete account" }).click();
    await other.getByRole("button", { name: "Delete permanently" }).click();
    await expect(
      other.getByRole("heading", { name: "Your account is deleted" }),
    ).toBeVisible();
    await expect(page.getByText("We stopped updating this Analysis")).toBeVisible();
    expect(await readdir(resumesDir(app))).toEqual([]);
    expect(
      await foundInData(app.dataDir, [OLD_TEXT, "jo@example.com", path.basename(directory)]),
    ).toEqual([]);
  });

  test("replacing the Resume stops it, and the new one stays", async ({ page, app }) => {
    const directory = await openStalled(page, app);
    const answer = await page.request.post(
      `${app.origin}${RESUME}/upload?replaces=${path.basename(directory)}`,
      { data: readFileSync(fixture("ten-pages")), headers: { origin: app.origin } },
    );
    expect((await answer.text()).trim()).toBe("{}");
    await expect(page.getByText("We stopped updating this Analysis")).toBeVisible();
    expect(await readdir(resumesDir(app))).toHaveLength(1);
    expect(await foundInData(app.dataDir, [OLD_TEXT])).toEqual([]);
    await page.getByRole("link", { name: "See what you have now" }).click();
    await expectResume(page, "Page 10");
  });

  test("an upload that is refused or rejected doesn't use up its tries", async ({
    page,
    app,
  }) => {
    const directory = await openStalled(page, app);
    const tries = async () =>
      JSON.parse(await readFile(path.join(directory, "tries.json"), "utf8")).count;
    const replace = async (data: Buffer) => {
      const answer = await page.request.post(
        `${app.origin}${RESUME}/upload?replaces=${path.basename(directory)}`,
        { data, headers: { origin: app.origin } },
      );
      return (await answer.text()).trim();
    };

    // This one is refused before it matters, so the run goes on.
    expect(await replace(Buffer.alloc(5 * 1024 * 1024 + 1))).toContain("too-large");
    await expectRunning(page);
    expect(await tries()).toBe(1);

    expect(await replace(readFileSync(fixture("damaged")))).toContain("damaged");
    await expect(page.getByText("We stopped updating this Analysis")).toBeVisible();
    expect(await tries()).toBe(0);
    await copyFile(fixture("clean-resume"), path.join(directory, "resume.pdf"));
    await page.getByRole("link", { name: "See what you have now" }).click();
    await expectDone(page);
  });

  test("a sudden stop of the app leaves the old Analysis, to be tried again", async ({
    page,
    app,
  }) => {
    const directory = await openStalled(page, app);
    await app.crash();
    // What a stop while the new one was being written leaves behind.
    await writeFile(path.join(directory, "analysis.json.new"), '{"rulesVersion":');
    await copyFile(fixture("clean-resume"), path.join(directory, "resume.pdf"));
    const restarted = await startApp({ DATA_DIR: app.dataDir });
    try {
      expect(await readdir(directory)).not.toContain("analysis.json.new");
      const release = await holdRefresh(page);
      await page.goto(restarted.origin + RESUME);
      await expectRunning(page);
      await expectResume(page, OLD_TEXT);
      release();
      await expectDone(page);
      await expectResume(page, "Jo Sample");
    } finally {
      await restarted.stop();
    }
  });
});

test.describe("with a limit of one upload", () => {
  test.use({ settings: { UPLOADS_PER_USER: "1" } });

  test("making an Analysis again doesn't count as an upload, or allow another", async ({
    page,
    app,
  }) => {
    const directory = await withResume(page, app);
    await madeByOtherRules(directory);
    await page.reload();
    await expectDone(page);
    const answer = await page.request.post(
      `${app.origin}${RESUME}/upload?replaces=${path.basename(directory)}`,
      { data: "not a PDF", headers: { origin: app.origin } },
    );
    expect(await answer.json()).toEqual({ problem: "rate-limited" });
  });
});

test("only its owner, on this site, can have an Analysis made again", async ({
  page,
  app,
  browser,
}) => {
  const directory = await withResume(page, app);
  const { other: old } = await madeByOtherRules(directory);
  const url = `${app.origin}${RESUME}/refresh?resume=${path.basename(directory)}`;
  const ask = async (who: Page, origin?: string) => {
    const headers: Record<string, string> = origin ? { origin } : {};
    const answer = await who.request.post(url, { headers });
    return { status: answer.status(), text: (await answer.text()).trim() };
  };

  expect((await ask(page)).status).toBe(500);
  expect((await ask(page, "https://attacker.example.com")).status).toBe(500);
  expect(await ask(await newPage(browser), app.origin)).toEqual({
    status: 401,
    text: '{"result":"signed-out"}',
  });
  const other = await newPage(browser);
  await signIn(other, app, "sam@example.com");
  const refused = { status: 409, text: '{"result":"changed"}' };
  expect(await ask(other, app.origin)).toEqual(refused);
  expect((await post(other, app.origin)).status).toBe(200);
  expect(await ask(other, app.origin)).toEqual(refused);
  // Opening the page doesn't do it by itself either.
  await page.request.get(app.origin + RESUME);
  expect(await readSaved(directory)).toEqual(old);
});

test.describe("without JavaScript", () => {
  test("the old Analysis is shown with a note", async ({ page, app, browser }) => {
    const directory = await withResume(page, app);
    await madeByOtherRules(directory);
    const context = await browser.newContext({
      javaScriptEnabled: false,
      storageState: await page.context().storageState(),
    });
    const plain = await context.newPage();
    await plain.goto(app.origin + RESUME);
    // Playwright's getByText never looks inside noscript.
    await expect(plain.locator("noscript p")).toBeVisible();
    await expect(plain.locator("noscript p")).toContainText("may be out of date. Turn on JavaScript");
    await expect(plain.getByRole("heading", { name: "No email address found" })).toBeVisible();
    await expect(plain.getByText("analysing your Resume again")).toHaveCount(0);
    await context.close();
  });
});

test("its messages fit a small phone", async ({ page, app }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const directory = await withResume(page, app);
  await madeByOtherRules(directory, -1, "damaged");
  const release = await holdRefresh(page);
  await page.reload();
  const expectToFit = async () =>
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
  await expectRunning(page);
  await expectToFit();
  release();
  await expect(outOfDate(page)).toBeVisible();
  await expectToFit();
});
