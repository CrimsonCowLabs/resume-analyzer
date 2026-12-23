import { readFileSync } from "node:fs";
import { chmod, cp, readdir } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Browser, Locator, Page } from "@playwright/test";
import { dataFiles, foundInData } from "./support/data-files";
import { addPasskey, Device, passkeyRow, usePasskey } from "./support/passkeys";
import { lastPost, repeat } from "./support/requests";
import {
  expectSignedIn,
  expectSignedOut,
  linkSentTo,
  openLink,
  requestLink,
  signIn,
} from "./support/sign-in";
import {
  BASE_PATH,
  expect,
  startApp,
  test as base,
  type RunningApp,
} from "./support/test";
import { expectResume, fixture, post, upload } from "./support/upload";

const RESUME = `${BASE_PATH}/resume`;

/** Gives each test an app of its own, because they look through all its data. */
const test = base.extend<{ settings: Record<string, string>; app: RunningApp }>({
  settings: [{}, { option: true }],
  app: async ({ settings }, use) => {
    const app = await startApp(settings);
    await use(app);
    await app.stop();
  },
});

async function newUser(browser: Browser, app: RunningApp, email: string) {
  const page = await (await browser.newContext()).newPage();
  await signIn(page, app, email);
  return page;
}

async function uploadFirst(page: Page, app: RunningApp, name = "clean-resume") {
  await page.goto(app.origin + RESUME);
  await upload(page, fixture(name));
  await expect(resumeHeading(page)).toBeVisible();
}

const resumeHeading = (page: Page) =>
  page.getByRole("heading", { level: 1, name: "Your Resume", exact: true });

const uploadHeading = (page: Page) =>
  page.getByRole("heading", { level: 1, name: "Upload your Resume" });

const resumesDir = (app: RunningApp) => path.join(app.dataDir, "resumes");
const saved = (app: RunningApp) => readdir(resumesDir(app));
const savedId = async (app: RunningApp) => {
  const ids = await saved(app);
  expect(ids).toHaveLength(1);
  return ids[0]!;
};

/** Chooses a file on the page that replaces a Resume, up to the confirmation. */
async function chooseReplacement(page: Page, app: RunningApp, name: string) {
  await page.goto(`${app.origin}${RESUME}/replace`);
  await upload(page, fixture(name));
  const dialog = page.getByRole("dialog", { name: "Replace your current Resume?" });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function replace(page: Page, app: RunningApp, name: string) {
  const dialog = await chooseReplacement(page, app, name);
  await dialog.getByRole("button", { name: "Replace Resume" }).click();
}

async function askToDeleteResume(page: Page) {
  await page.getByRole("button", { name: "Delete Resume" }).click();
  return page.getByRole("dialog", { name: "Delete your Resume?" });
}

async function deleteResume(page: Page) {
  const dialog = await askToDeleteResume(page);
  await dialog.getByRole("button", { name: "Delete permanently" }).click();
}

async function askToDeleteAccount(page: Page, app: RunningApp) {
  await page.goto(`${app.origin}${BASE_PATH}/settings`);
  await page.getByRole("button", { name: "Delete account" }).click();
  return page.getByRole("dialog", { name: "Delete your account?" });
}

async function deleteAccount(page: Page, app: RunningApp) {
  const dialog = await askToDeleteAccount(page, app);
  await dialog.getByRole("button", { name: "Delete permanently" }).click();
}

const expectResumeDeleted = (page: Page) =>
  expect(
    page.getByRole("heading", { level: 1, name: "Your Resume is deleted" }),
  ).toBeVisible();

const expectAccountDeleted = (page: Page) =>
  expect(
    page.getByRole("heading", { level: 1, name: "Your account is deleted" }),
  ).toBeVisible();

/** Waits until the app is analysing a PDF that never finishes by itself. */
const expectAnalysing = (page: Page) =>
  expect(page.getByRole("status")).toContainText("Step 2 of 2");

test.describe("replacing a Resume", () => {
  test("asks first, then shows the new one and removes the old one", async ({
    page,
    app,
  }) => {
    await signIn(page, app, "jo@example.com");
    await uploadFirst(page, app);
    await expectResume(page, "Jo Sample");
    const oldId = await savedId(app);

    await page.getByRole("link", { name: "Replace Resume" }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Replace your Resume" }),
    ).toBeVisible();
    await expect(page.getByText("Up to 10 pages")).toBeVisible();

    // Changing one's mind, by keyboard, sends nothing.
    let uploads = 0;
    page.on("request", (request) => {
      if (request.url().includes("/upload")) uploads++;
    });
    const dialog = await chooseReplacement(page, app, "ten-pages");
    await expect(dialog).toContainText("your current PDF and its Analysis are deleted");
    await expect(dialog).toContainText("permanent");
    await expect(
      dialog.getByRole("button", { name: "Keep the current one" }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Upload and analyse" }),
    ).toBeFocused();
    expect(uploads).toBe(0);
    expect(await saved(app)).toEqual([oldId]);

    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await expect(dialog.getByRole("button", { name: "Replace Resume" })).toBeFocused();
    const shown = page.waitForResponse((response) => response.url().endsWith("/pdf"));
    await page.keyboard.press("Enter");

    const pdf = await shown;
    expect(pdf.url()).not.toContain(oldId);
    await expectResume(page, "Page 10");
    await expect(page).toHaveURL(app.origin + RESUME);
    await expect(page.getByRole("img", { name: "Page 1 of 10" })).toBeVisible();
    expect(await (await page.request.get(pdf.url())).body()).toEqual(
      readFileSync(fixture("ten-pages")),
    );
    expect((await page.request.get(`${app.origin}${RESUME}/${oldId}/pdf`)).status()).toBe(404);
    expect(await savedId(app)).not.toBe(oldId);
    expect(await foundInData(app.dataDir, ["Jo Sample", oldId])).toEqual([]);
  });

  test("leaves the current one alone if the new one is rejected or fails", async ({
    page,
    app,
  }) => {
    await signIn(page, app, "jo@example.com");
    await uploadFirst(page, app);
    const before = await dataFiles(resumesDir(app));

    for (const [name, message] of [
      ["damaged", "This PDF is damaged"],
      ["eleven-pages", "This PDF has more than 10 pages"],
      ["crashes-parser", "Something in this PDF stopped us from reading it"],
    ] as const) {
      await replace(page, app, name);
      await expect(page.getByRole("main").getByRole("alert")).toContainText(
        message,
        { timeout: 25_000 },
      );
      await expect(page.getByLabel("Your resume as a PDF")).toBeFocused();
      expect(await dataFiles(resumesDir(app))).toEqual(before);
    }
    await page.goto(app.origin + RESUME);
    await expectResume(page, "Jo Sample");
  });

  test("needs the confirmed Resume to be the current one", async ({
    page,
    app,
    browser,
  }) => {
    await signIn(page, app, "jo@example.com");
    await uploadFirst(page, app);
    const first = await savedId(app);
    const send = async (who: Page, replaces: string) => {
      const answer = await who.request.post(
        `${app.origin}${RESUME}/upload?replaces=${replaces}`,
        { data: readFileSync(fixture("no-phone")), headers: { origin: app.origin } },
      );
      return { status: answer.status(), text: (await answer.text()).trim() };
    };
    const refused = { status: 409, text: '{"problem":"changed"}' };

    expect(await post(page, app.origin)).toEqual({
      status: 409,
      text: '{"problem":"already-has-one"}',
    });
    expect(await send(page, "")).toEqual(refused);
    const other = await newUser(browser, app, "sam@example.com");
    expect(await send(other, first)).toEqual(refused);
    expect(await saved(app)).toEqual([first]);

    // Two tabs replace it at once.
    const answers = await Promise.all([send(page, first), send(page, first)]);
    expect(answers.filter(({ text }) => text === "{}")).toHaveLength(1);
    const second = await savedId(app);
    expect(second).not.toBe(first);

    // A tab that was open all along agreed to replace the first one.
    const stale = await page.context().newPage();
    const dialog = await chooseReplacement(stale, app, "ten-pages");
    expect(await send(page, second)).toMatchObject({ text: "{}" });
    const third = await savedId(app);
    await dialog.getByRole("button", { name: "Replace Resume" }).click();
    await expect(
      stale.getByText("Your Resume was replaced or deleted after you opened this page"),
    ).toBeVisible();
    await stale.getByRole("link", { name: "See your Resume" }).click();
    await expect(resumeHeading(stale)).toBeVisible();
    expect(await saved(app)).toEqual([third]);
  });

  test("keeps exactly one complete Resume, wherever the app stops", async ({
    page,
    app,
  }) => {
    test.setTimeout(60_000);
    await signIn(page, app, "jo@example.com");
    await uploadFirst(page, app);
    const first = await savedId(app);

    // During the analysis.
    await replace(page, app, "stalls-parser");
    await expectAnalysing(page);
    await app.crash();
    // While the new one is being written, and once it has been.
    const inResumes = (...names: string[]) => path.join(resumesDir(app), ...names);
    await cp(inResumes(first), inResumes("complete"), { recursive: true });
    await cp(inResumes(first, "resume.pdf"), inResumes("half", "resume.pdf"));
    let restarted = await startApp({ DATA_DIR: app.dataDir });
    try {
      expect(await saved(app)).toEqual([first]);
      await page.goto(restarted.origin + RESUME);
      await expectResume(page, "Jo Sample");
      await restarted.crash();

      // Once the database has the new one, but before the old one is removed.
      await cp(inResumes(first), inResumes("new"), { recursive: true });
      const db = new DatabaseSync(path.join(app.dataDir, "resume-analyzer.db"));
      db.exec("UPDATE resume SET id = 'new'");
      db.close();
      restarted = await startApp({ DATA_DIR: app.dataDir });
      expect(await saved(app)).toEqual(["new"]);
      await page.goto(restarted.origin + RESUME);
      await expectResume(page, "Jo Sample");
    } finally {
      await restarted.stop();
    }
  });

  test("says so if the old one can't be removed yet, and keeps trying", async ({
    page,
    app,
  }) => {
    await signIn(page, app, "jo@example.com");
    await uploadFirst(page, app);
    const oldId = await savedId(app);
    await chmod(path.join(resumesDir(app), oldId), 0o500);

    await replace(page, app, "ten-pages");
    await expect(
      page.getByText("we couldn’t remove the old one from our disk yet"),
    ).toBeVisible();
    await page.getByRole("link", { name: "See your new Resume" }).click();
    await expectResume(page, "Page 10");
    expect(await saved(app)).toHaveLength(2);

    await chmod(path.join(resumesDir(app), oldId), 0o700);
    await expect.poll(() => saved(app), { timeout: 20_000 }).toHaveLength(1);
    expect(await saved(app)).not.toContain(oldId);
    expect(app.logs()).toContain("could not be removed yet (EACCES)");
    expect(app.logs()).not.toContain(oldId);
  });
});

test.describe("deleting a Resume", () => {
  test("asks first, then removes the PDF and Analysis and keeps the account", async ({
    page,
    app,
  }) => {
    await signIn(page, app, "jo@example.com");
    await uploadFirst(page, app);
    const id = await savedId(app);
    const stale = await page.context().newPage();
    await stale.goto(app.origin + RESUME);

    const button = page.getByRole("button", { name: "Delete Resume" });
    await button.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Delete your Resume?" });
    await expect(dialog).toContainText("deletes your PDF and its Analysis");
    await expect(dialog).toContainText("permanent");
    await expect(dialog).toHaveAccessibleDescription(/your PDF and its Analysis/);
    await expect(dialog.getByRole("button", { name: "Keep it" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dialog).toBeHidden();
    await expect(button).toBeFocused();
    expect(await saved(app)).toEqual([id]);

    await deleteResume(page);
    await expectResumeDeleted(page);
    await expect(page.getByText("Your account stays")).toBeVisible();
    await expectSignedIn(page, "jo@example.com");
    expect(await saved(app)).toEqual([]);
    expect(await foundInData(app.dataDir, ["Jo Sample", id])).toEqual([]);
    expect((await page.request.get(`${app.origin}${RESUME}/${id}/pdf`)).status()).toBe(404);

    // Asking again, from a tab that still shows it, does no harm.
    await deleteResume(stale);
    await expectResumeDeleted(stale);

    // Going back doesn't show it either.
    await page.goBack();
    await expect(page.getByText("Jo Sample")).toHaveCount(0);
    await uploadFirst(page, app, "ten-pages");
    await expectResume(page, "Page 10");
  });

  test("leaves a Resume that has replaced the confirmed one", async ({
    page,
    app,
  }) => {
    await signIn(page, app, "jo@example.com");
    await uploadFirst(page, app);
    const stale = await page.context().newPage();
    await stale.goto(app.origin + RESUME);
    await replace(page, app, "ten-pages");
    await expectResume(page, "Page 10");

    await deleteResume(stale);
    await expect(stale.getByRole("dialog").getByRole("alert")).toContainText(
      "nothing was deleted",
    );
    await stale.reload();
    await expectResume(stale, "Page 10");
  });

  test("stops an upload that would have replaced it", async ({
    page,
    app,
    browser,
  }) => {
    await signIn(page, app, "jo@example.com");
    await uploadFirst(page, app);
    const replacing = await page.context().newPage();
    await replace(replacing, app, "stalls-parser");
    await expectAnalysing(replacing);
    const second = await newUser(browser, app, "sam@example.com");
    await upload(second, fixture("stalls-parser"));
    await expectAnalysing(second);

    await page.goto(app.origin + RESUME);
    await deleteResume(page);
    await expectResumeDeleted(page);
    await expect(
      replacing.getByText("deleted while this PDF was being analysed"),
    ).toBeVisible();
    expect(await saved(app)).toEqual([]);

    // Its place is free long before the 30 seconds an analysis can take.
    await uploadFirst(page, app);
    await expectResume(page, "Jo Sample");
  });

  test("says so if a file can't be removed yet, and removes it on a restart", async ({
    page,
    app,
  }) => {
    await signIn(page, app, "jo@example.com");
    await uploadFirst(page, app);
    const directory = path.join(resumesDir(app), await savedId(app));
    await chmod(directory, 0o500);

    await deleteResume(page);
    await expect(page.getByRole("main").getByRole("alert")).toContainText(
      "we couldn’t remove all of it from our disk yet",
    );
    await expect(page.getByText("permanently gone")).toHaveCount(0);
    await page.goto(app.origin + RESUME);
    await expect(uploadHeading(page)).toBeVisible();

    // It can't stop the app from starting either.
    await app.crash();
    const stuck = await startApp({ DATA_DIR: app.dataDir });
    expect(await saved(app)).toHaveLength(1);
    await stuck.crash();
    await chmod(directory, 0o700);
    const restarted = await startApp({ DATA_DIR: app.dataDir });
    expect(await saved(app)).toEqual([]);
    await stuck.stop();
    await restarted.stop();
  });
});

test.describe("deleting an account", () => {
  test("asks first, then leaves nothing of it and signs out everywhere", async ({
    page,
    app,
    browser,
  }) => {
    const device = await Device.addTo(page);
    await signIn(page, app, "jo@example.com");
    await addPasskey(page, app, "Work laptop");
    await uploadFirst(page, app);
    const elsewhere = await newUser(browser, app, "jo@example.com");
    // Someone whose address contains the other one, who isn't affected.
    const other = await newUser(browser, app, "not-jo@example.com");
    await Device.addTo(other);
    await addPasskey(other, app, "Sam’s phone");
    await uploadFirst(other, app, "no-email");
    const visitor = await (await browser.newContext()).newPage();
    await requestLink(visitor, app, "not-jo@example.com");
    const othersLink = await linkSentTo(app, "not-jo@example.com", 2);

    // A sign-in link that hasn't been used, and a passkey that is half added.
    await requestLink(visitor, app, "jo@example.com");
    const unusedLink = await linkSentTo(app, "jo@example.com", 3);
    const adding = await page.context().newPage();
    await Device.addTo(adding);
    let finishAdding = () => {};
    const held = new Promise<void>((resolve) => (finishAdding = resolve));
    let started = () => {};
    const isHeld = new Promise<void>((resolve) => (started = resolve));
    await adding.goto(`${app.origin}${BASE_PATH}/settings`);
    await adding.route("**/settings", async (route) => {
      if (route.request().postData()?.includes("attestationObject")) {
        started();
        await held;
      }
      await route.continue();
    });
    await adding.getByLabel("Name for a new passkey").fill("Tablet");
    await adding.getByRole("button", { name: "Add a passkey" }).click();
    await isHeld;

    const db = new DatabaseSync(path.join(app.dataDir, "resume-analyzer.db"));
    const userId = String(
      db.prepare("SELECT id FROM user WHERE email = 'jo@example.com'").get()?.id,
    );
    const sessions = db
      .prepare("SELECT token FROM session WHERE userId = ?")
      .all(userId)
      .map(({ token }) => String(token));
    db.close();
    expect(sessions).toHaveLength(2);
    const traces = [
      '"jo@example.com"',
      "Work laptop",
      userId,
      ...sessions,
      ...(await device.passkeys()).map(({ credentialId }) =>
        Buffer.from(credentialId, "base64").toString("base64url"),
      ),
    ];
    expect(await foundInData(app.dataDir, traces)).toEqual(traces);

    let dialog = await askToDeleteAccount(page, app);
    for (const text of [
      "jo@example.com",
      "your Resume and its Analysis",
      "your passkeys",
      "signed out on every device",
      "permanent",
    ]) {
      await expect(dialog).toContainText(text);
    }
    await expect(dialog).not.toContainText("Signups are closed");
    await expect(dialog.getByRole("button", { name: "Keep it" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("button", { name: "Delete account" })).toBeFocused();

    dialog = await askToDeleteAccount(page, app);
    await dialog.getByRole("button", { name: "Delete permanently" }).click();
    await expectAccountDeleted(page);
    await expect(page.getByText("permanently gone")).toBeVisible();
    await expectSignedOut(page);
    const cookies = await page.context().cookies(app.origin + BASE_PATH);
    expect(cookies.filter(({ name }) => name.includes("session"))).toEqual([]);

    // The address is also part of the other one, so look for all that precede it.
    expect(await foundInData(app.dataDir, traces)).toEqual([]);
    for (const [name, bytes] of await dataFiles(app.dataDir)) {
      const text = bytes.toString("latin1").replaceAll("not-jo@example.com", "");
      expect(text.includes("jo@example.com"), name).toBe(false);
    }
    expect(await saved(app)).toHaveLength(1);

    await page.goBack();
    await expectSignedOut(page);
    await expect(page.getByText("Jo Sample")).toHaveCount(0);
    await elsewhere.goto(app.origin + RESUME);
    await expect(elsewhere).toHaveURL(`${app.origin}${BASE_PATH}/sign-in`);
    finishAdding();
    await expect(adding).toHaveURL(`${app.origin}${BASE_PATH}/sign-in`);
    await openLink(visitor, unusedLink);
    await expect(
      visitor.getByRole("heading", { name: "This link no longer works" }),
    ).toBeVisible();
    await usePasskey(page, app);
    await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
    await expectSignedOut(page);
    expect(await foundInData(app.dataDir, [userId])).toEqual([]);

    // The other User notices nothing.
    await other.goto(app.origin + RESUME);
    await expectResume(other, "Jo Sample");
    await other.goto(`${app.origin}${BASE_PATH}/settings`);
    await expect(passkeyRow(other, "Sam’s phone")).toBeVisible();
    await openLink(visitor, othersLink);
    await expectSignedIn(visitor, "not-jo@example.com");

    // Signing up again starts empty.
    await signIn(page, app, "jo@example.com");
    await expect(uploadHeading(page)).toBeVisible();
    await page.goto(`${app.origin}${BASE_PATH}/settings`);
    await expect(page.getByText("You have no passkeys")).toBeVisible();
    for (const secret of ["jo@example.com", "Jo Sample", "clean-resume"]) {
      expect(app.logs()).not.toContain(secret);
    }
  });

  test("stops an upload, which saves nothing", async ({ page, app }) => {
    await signIn(page, app, "jo@example.com");
    const uploading = await page.context().newPage();
    await uploading.goto(app.origin + RESUME);
    await upload(uploading, fixture("stalls-parser"));
    await expectAnalysing(uploading);

    await deleteAccount(page, app);
    await expectAccountDeleted(page);
    await expect(
      uploading.getByText("deleted while this PDF was being analysed"),
    ).toBeVisible();
    expect(await saved(app)).toEqual([]);
  });

  test("deletes only the account that was confirmed", async ({ page, app }) => {
    await signIn(page, app, "jo@example.com");
    const dialog = await askToDeleteAccount(page, app);
    const tab = await page.context().newPage();
    await tab.goto(app.origin + BASE_PATH);
    await tab.getByRole("button", { name: "Sign out" }).click();
    await expectSignedOut(tab);
    await signIn(tab, app, "sam@example.com");

    await dialog.getByRole("button", { name: "Delete permanently" }).click();
    await expect(dialog.getByRole("alert")).toContainText("nothing was deleted");
    await tab.reload();
    await expectSignedIn(tab, "sam@example.com");
  });

  test("deletes all of it or nothing, and can be tried again", async ({
    page,
    app,
  }) => {
    await signIn(page, app, "jo@example.com");
    await uploadFirst(page, app);
    const id = await savedId(app);
    const dialog = await askToDeleteAccount(page, app);

    // Something else is writing to the database, for longer than the app waits.
    const db = new DatabaseSync(path.join(app.dataDir, "resume-analyzer.db"));
    db.exec("BEGIN IMMEDIATE");
    await dialog.getByRole("button", { name: "Delete permanently" }).click();
    await expect(dialog.getByRole("status")).toContainText("Please wait");
    await page.keyboard.press("Escape");
    await expect(dialog.getByRole("alert")).toContainText(
      "Something went wrong and nothing was deleted",
      { timeout: 20_000 },
    );
    await expect(dialog.getByRole("button", { name: "Keep it" })).toBeFocused();
    db.exec("ROLLBACK");
    db.close();
    expect(await saved(app)).toEqual([id]);

    await dialog.getByRole("button", { name: "Delete permanently" }).click();
    await expectAccountDeleted(page);
    expect(await saved(app)).toEqual([]);
  });

  test("says so if a file can't be removed yet", async ({ page, app }) => {
    await signIn(page, app, "jo@example.com");
    await uploadFirst(page, app);
    const directory = path.join(resumesDir(app), await savedId(app));
    await chmod(directory, 0o500);

    await deleteAccount(page, app);
    await expectAccountDeleted(page);
    await expect(page.getByRole("main").getByRole("alert")).toContainText(
      "we couldn’t remove everything from our disk yet",
    );
    await chmod(directory, 0o700);
    await expect.poll(() => saved(app), { timeout: 20_000 }).toEqual([]);
  });
});

test.describe("while signups are closed", () => {
  test("deleting an account warns that there is no way back", async ({
    page,
    app,
  }) => {
    await signIn(page, app, "jo@example.com");
    await app.crash();
    const closed = await startApp({ DATA_DIR: app.dataDir, SIGNUPS_OPEN: "false" });
    await expect(await askToDeleteAccount(page, closed)).toContainText(
      "Signups are closed at the moment",
    );
    await closed.stop();
  });
});

test("another site can't delete anything for a User", async ({ page, app }) => {
  await signIn(page, app, "jo@example.com");
  await uploadFirst(page, app);
  // Cancelled in the browser, to be sent from elsewhere instead.
  await page.route("**/*", (route) =>
    route.request().method() === "POST" ? route.abort() : route.continue(),
  );
  const requests = [
    await lastPost(page, async () => {
      await deleteResume(page);
      await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
        "We lost the connection",
      );
    }),
    await lastPost(page, async () => {
      await deleteAccount(page, app);
      await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
        "We lost the connection",
      );
    }),
  ];

  for (const request of requests) {
    for (const origin of ["null", "https://attacker.example.com"]) {
      await repeat(page, request, { headers: { origin } });
    }
  }
  expect(await saved(app)).toHaveLength(1);
  await page.goto(app.origin + RESUME);
  await expectSignedIn(page, "jo@example.com");
  await expectResume(page, "Jo Sample");
});

test("what an earlier version deleted can't be recovered after an upgrade", async ({
  app,
}) => {
  await app.crash();
  // Earlier versions left deleted rows in the file, here also in a log beside it.
  const db = new DatabaseSync(path.join(app.dataDir, "resume-analyzer.db"));
  db.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0");
  const add = db.prepare(
    "INSERT INTO verification (id, identifier, value, expiresAt, createdAt, updatedAt) VALUES (?, ?, ?, 0, 0, 0)",
  );
  for (let i = 0; i < 100; i++) add.run(`id${i}`, `x${i}`, `gone${i}@example.com`);
  db.exec("PRAGMA wal_checkpoint; DELETE FROM verification");
  // A copy, because closing the database properly would tidy up.
  const copy = `${app.dataDir}-copy`;
  await cp(app.dataDir, copy, { recursive: true });
  db.close();
  expect((await dataFiles(copy)).has("resume-analyzer.db-wal")).toBe(true);
  expect(await foundInData(copy, ["gone50@example.com"])).toHaveLength(1);

  const upgraded = await startApp({ DATA_DIR: copy });
  await upgraded.crash();
  expect(await foundInData(copy, ["@example.com"])).toEqual([]);
  expect([...(await dataFiles(copy)).keys()]).toEqual(["resume-analyzer.db"]);
  await upgraded.stop();
});

test("the pages and dialogs fit a small phone", async ({ page, app }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const expectToFit = async () => {
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width).toBeLessThanOrEqual(320);
  };
  const expectInside = async (dialog: Locator) => {
    const { x, y, width, height } = (await dialog.boundingBox())!;
    expect(Math.min(x, y)).toBeGreaterThanOrEqual(0);
    expect(x + width).toBeLessThanOrEqual(320);
    expect(y + height).toBeLessThanOrEqual(640);
  };
  await signIn(page, app, "jo.with.a.long.address@example.com");
  await uploadFirst(page, app);
  await expectToFit();
  await expectInside(await askToDeleteResume(page));
  await expectInside(await askToDeleteAccount(page, app));
  await expectToFit();
  await expectInside(await chooseReplacement(page, app, "ten-pages"));
  await expectToFit();
  await page.goto(app.origin + RESUME);
  await deleteResume(page);
  await expectResumeDeleted(page);
  await expectToFit();
  await deleteAccount(page, app);
  await expectAccountDeleted(page);
  await expectToFit();
});
