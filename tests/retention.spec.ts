import { chmod, readdir } from "node:fs/promises";
import path from "node:path";
import type { Browser, Page } from "@playwright/test";
import { DAY, HOUR, passTime, withDatabase } from "./support/cleanup";
import { foundInData } from "./support/data-files";
import { addPasskey, Device, usePasskey } from "./support/passkeys";
import { expectSignedIn, signIn } from "./support/sign-in";
import { test as base, type Sent } from "./support/resend";
import { BASE_PATH, expect, startApp, type RunningApp } from "./support/test";
import { expectResume, fixture, upload } from "./support/upload";

/** Gives each test an app of its own, because they move its clock. */
const test = base.extend<{ app: RunningApp }>({
  app: async ({}, use) => {
    const app = await startApp();
    await use(app);
    await app.stop();
  },
});

const RESUME = `${BASE_PATH}/resume`;

async function uploadFirst(page: Page, app: RunningApp, name = "clean-resume") {
  await page.goto(app.origin + RESUME);
  await upload(page, fixture(name));
  await expect(
    page.getByRole("heading", { level: 1, name: "Your Resume", exact: true }),
  ).toBeVisible();
}

async function newUser(browser: Browser, app: RunningApp, email: string) {
  const page = await (await browser.newContext()).newPage();
  await signIn(page, app, email);
  return page;
}

const saved = (app: RunningApp) => readdir(path.join(app.dataDir, "resumes"));

const warningsTo = async (app: RunningApp, email: string) =>
  (await app.emailsTo(email)).filter(({ subject }) => subject.includes("deleted"));

/** The time after which a warning says that the Resume goes. */
function deadlineIn(text: string): number {
  const [, date, time] = /after (\d+ \w+ \d{4}) at (\d\d:\d\d) UTC/.exec(text)!;
  return Date.parse(`${date} ${time} UTC`);
}

test("a forgotten Resume is deleted after 90 days, with a warning 7 days before", async ({
  page,
  app,
  browser,
}) => {
  await signIn(page, app, "jo@example.com");
  await uploadFirst(page, app);
  const [id] = await saved(app);
  const signedInAt = Date.now();
  await newUser(browser, app, "no-resume@example.com");

  await passTime(app, 83 * DAY - HOUR);
  expect(await warningsTo(app, "jo@example.com")).toEqual([]);

  await passTime(app, HOUR);
  const [warning] = await warningsTo(app, "jo@example.com");
  expect(warning!.subject).toContain("Resume Analyzer");
  expect(warning!.text).toContain("PDF and its Analysis");
  expect(warning!.text).toContain("Your account stays");
  expect(warning!.text).toMatch(
    new RegExp(`^${app.origin}${BASE_PATH}/sign-in$`, "m"),
  );
  expect(warning!.text).not.toMatch(/Jo Sample|clean-resume/);
  const deadline = deadlineIn(warning!.text);
  expect(deadline).toBeGreaterThanOrEqual(signedInAt + 90 * DAY - 60_000);
  expect(deadline).toBeLessThan(signedInAt + 90 * DAY + 5 * 60_000);

  // Two hours short of 90 days, after a run on every day in between.
  for (let day = 0; day < 6; day++) await passTime(app, DAY);
  await passTime(app, 22 * HOUR);
  expect(await saved(app)).toEqual([id]);

  await passTime(app, 3 * HOUR);
  expect(await saved(app)).toEqual([]);
  expect(await foundInData(app.dataDir, ["Jo Sample", id!])).toEqual([]);
  await passTime(app, 100 * DAY);
  expect(await warningsTo(app, "jo@example.com")).toHaveLength(1);
  expect(await app.emailsTo("no-resume@example.com")).toHaveLength(1);

  // The account is still there, and empty.
  await app.crash();
  const closed = await startApp({ DATA_DIR: app.dataDir, SIGNUPS_OPEN: "false" });
  await signIn(page, closed, "jo@example.com");
  await expect(
    page.getByRole("heading", { level: 1, name: "Upload your Resume" }),
  ).toBeVisible();
  await closed.stop();
  for (const secret of ["jo@example.com", "Jo Sample", "clean-resume", id!]) {
    expect(app.logs()).not.toContain(secret);
  }
});

for (const method of ["magic link", "passkey"]) {
  test(`signing in by ${method} after the warning keeps the Resume, until it is forgotten again`, async ({
    page,
    app,
  }) => {
    await Device.addTo(page);
    await signIn(page, app, "jo@example.com");
    await addPasskey(page, app, "Phone");
    await uploadFirst(page, app);
    const [id] = await saved(app);

    await passTime(app, 83 * DAY);
    const [first] = await warningsTo(app, "jo@example.com");
    await passTime(app, 6 * DAY + 20 * HOUR);
    if (method === "passkey") await usePasskey(page, app);
    else await signIn(page, app, "jo@example.com");
    await expectSignedIn(page, "jo@example.com");
    await page.goto(app.origin + RESUME);
    await expectResume(page, "Jo Sample");

    await passTime(app, 82 * DAY);
    expect(await saved(app)).toEqual([id]);
    expect(await warningsTo(app, "jo@example.com")).toHaveLength(1);

    await passTime(app, DAY + HOUR);
    const warnings = await warningsTo(app, "jo@example.com");
    expect(warnings).toHaveLength(2);
    expect(deadlineIn(warnings[1]!.text)).toBeGreaterThan(
      deadlineIn(first!.text) + 89 * DAY,
    );
    await passTime(app, 6 * DAY);
    expect(await saved(app)).toEqual([id]);
    await passTime(app, DAY + HOUR);
    expect(await saved(app)).toEqual([]);
  });
}

test("while a warning can't be sent it is tried again, and the Resume stays until 7 days after it was", async ({
  page,
  app,
}) => {
  await signIn(page, app, "jo@example.com");
  await uploadFirst(page, app);
  const inbox = path.join(path.dirname(app.dataDir), "support", "inbox");
  await chmod(inbox, 0o500);
  for (const days of [83, 7, 7, 7]) await passTime(app, days * DAY);
  expect(await saved(app)).toHaveLength(1);
  expect(app.logs()).toContain("could not be sent, so the Resume stays for now");
  expect(app.logs()).not.toContain("jo@example.com");

  await chmod(inbox, 0o700);
  await passTime(app, HOUR);
  const sentAt = Date.now() + 104 * DAY + HOUR;
  const [warning] = await warningsTo(app, "jo@example.com");
  const deadline = deadlineIn(warning!.text);
  // It may be the email that was first tried an hour before, unchanged.
  expect(deadline).toBeGreaterThan(sentAt + 7 * DAY - HOUR - 2 * 60_000);
  expect(deadline).toBeLessThan(sentAt + 7 * DAY + 60_000);
  await passTime(app, 7 * DAY - HOUR);
  expect(await saved(app)).toHaveLength(1);
  await passTime(app, 2 * HOUR);
  expect(await saved(app)).toEqual([]);
  expect(await warningsTo(app, "jo@example.com")).toHaveLength(1);
});

test("a Resume whose files can't be removed yet is out of reach, and goes later", async ({
  page,
  app,
}) => {
  await signIn(page, app, "jo@example.com");
  await uploadFirst(page, app);
  const directory = path.join(app.dataDir, "resumes", (await saved(app))[0]!);
  await chmod(directory, 0o500);
  await passTime(app, 83 * DAY);
  await passTime(app, 7 * DAY + HOUR);
  expect(app.logs()).toContain("could not be removed yet (EACCES)");
  expect(await saved(app)).toHaveLength(1);
  await signIn(page, app, "jo@example.com");
  await expect(
    page.getByRole("heading", { level: 1, name: "Upload your Resume" }),
  ).toBeVisible();

  await chmod(directory, 0o700);
  await expect.poll(() => saved(app), { timeout: 20_000 }).toEqual([]);
});

test("expired sessions, requests and rate limits are cleared", async ({ page, app }) => {
  await signIn(page, app, "jo@example.com");
  const rows = () =>
    withDatabase(app.dataDir, (db) =>
      ["session", "verification", "rate_limit_use"].map(
        (table) => db.prepare(`SELECT * FROM ${table}`).all().length,
      ),
    );
  const token = withDatabase(app.dataDir, (db) =>
    String(db.prepare("SELECT token FROM session").get()?.token),
  );
  // Asking for a passkey leaves a request that nobody finishes.
  await page.route("**/settings", (route) =>
    route.request().postData()?.includes("attestationObject")
      ? route.abort()
      : route.continue(),
  );
  await Device.addTo(page);
  await page.goto(`${app.origin}${BASE_PATH}/settings`);
  await page.getByLabel("Name for a new passkey").fill("Tablet");
  await page.getByRole("button", { name: "Add a passkey" }).click();
  await expect.poll(() => rows()[1]).toBe(1);

  await passTime(app, 2 * HOUR);
  expect(rows()).toEqual([1, 0, 0]);
  await passTime(app, 29 * DAY);
  expect(rows()).toEqual([1, 0, 0]);
  await passTime(app, DAY);
  expect(rows()).toEqual([0, 0, 0]);
  expect(await foundInData(app.dataDir, [token])).toEqual([]);
});

test.describe("through Resend", () => {
  /** Signs Users up, each with a Resume, and then stops the app. */
  async function prepare(browser: Browser, directory: string, emails: string[]) {
    const app = await startApp({ DATA_DIR: path.join(directory, "data") });
    const pages = [];
    for (const email of emails) {
      const page = await newUser(browser, app, email);
      await uploadFirst(page, app);
      pages.push(page);
    }
    await app.crash();
    return { app, pages };
  }

  const setLastSignIn = (app: RunningApp, email: string, time: number | null) =>
    withDatabase(app.dataDir, (db) =>
      db
        .prepare("UPDATE user SET lastSignInAt = ? WHERE email = ?")
        .run(time === null ? null : new Date(time).toISOString(), email),
    );

  /** Makes a warning that wasn't confirmed due again, as if its wait were over. */
  const endWait = (app: RunningApp) =>
    withDatabase(app.dataDir, (db) =>
      db.exec("UPDATE deletion_warning SET next_try_at = 0"),
    );

  const recipients = (sent: Sent[]) => sent.map(({ body }) => body.to);

  test("a Resume long past 90 days is warned about first, once, and one with no known sign-in is left alone", async ({
    browser,
    directory,
    startWithResend,
    sentToResend,
  }) => {
    const { app } = await prepare(browser, directory, [
      "old@example.com",
      "unknown@example.com",
      "recent@example.com",
    ]);
    setLastSignIn(app, "old@example.com", Date.now() - 400 * DAY);
    setLastSignIn(app, "unknown@example.com", null);

    const started = Date.now();
    // Both look for work at once, as when one copy replaces another.
    const copies = await Promise.all([
      startWithResend({ FAKE_RESEND_DELAY: "1000" }),
      startWithResend({ FAKE_RESEND_DELAY: "1000" }),
    ]);
    await expect.poll(async () => recipients(await sentToResend())).toEqual([
      "old@example.com",
    ]);
    const [{ body }] = (await sentToResend()) as [Sent];
    expect(deadlineIn(body.text)).toBeGreaterThanOrEqual(started + 7 * DAY);
    const isSent = () =>
      withDatabase(app.dataDir, (db) =>
        db.prepare("SELECT sent_at FROM deletion_warning").all(),
      ).every(({ sent_at }) => sent_at !== null);
    await expect.poll(isSent).toBe(true);
    await Promise.all(copies.map((copy) => copy.crash()));

    const again = await startWithResend();
    await new Promise((resolve) => setTimeout(resolve, 2000));
    expect(await sentToResend()).toHaveLength(1);
    expect(await saved(app)).toHaveLength(3);
    for (const log of [...copies, again].map((copy) => copy.logs())) {
      expect(log).not.toContain("@example.com");
    }
  });

  test("a warning that Resend may already have is sent again as the same email", async ({
    browser,
    directory,
    startWithResend,
    sentToResend,
  }) => {
    const { app } = await prepare(browser, directory, ["jo@example.com"]);
    setLastSignIn(app, "jo@example.com", Date.now() - 84 * DAY);

    // The link in the email has it, and the port differs each time.
    const PUBLIC_ORIGIN = "http://localhost:3000";
    // The app stops before it hears that the email was sent.
    const first = await startWithResend({ PUBLIC_ORIGIN, FAKE_RESEND_DELAY: "20000" });
    await expect.poll(async () => (await sentToResend()).length).toBe(1);
    await first.crash();
    endWait(app);
    // Then Resend fails without saying what became of it.
    const second = await startWithResend({ PUBLIC_ORIGIN, FAKE_RESEND_STATUS: "500" });
    await expect.poll(second.logs).toContain("Tries so far: 2");
    await second.crash();
    endWait(app);
    // A refusal says nothing about the first two.
    const third = await startWithResend({ PUBLIC_ORIGIN, FAKE_RESEND_STATUS: "429" });
    await expect.poll(third.logs).toContain("Tries so far: 3");
    await third.crash();
    endWait(app);
    await startWithResend({ PUBLIC_ORIGIN });
    await expect.poll(async () => (await sentToResend()).length).toBe(4);

    const [one, ...repeats] = await sentToResend();
    expect(one!.idempotencyKey).toBeTruthy();
    expect(repeats).toEqual([one, one, one]);
  });

  test("an address that Resend refuses keeps its Resume and doesn't hold up the others", async ({
    browser,
    directory,
    startWithResend,
    sentToResend,
  }) => {
    const { app } = await prepare(browser, directory, [
      "refused@example.com",
      "jo@example.com",
    ]);
    setLastSignIn(app, "refused@example.com", Date.now() - 400 * DAY);
    setLastSignIn(app, "jo@example.com", Date.now() - 84 * DAY);

    const env = {
      FAKE_RESEND_STATUS: "422",
      FAKE_RESEND_REFUSES: "refused@example.com",
    };
    const first = await startWithResend(env);
    await expect
      .poll(async () => recipients(await sentToResend()))
      .toEqual(["refused@example.com", "jo@example.com"]);
    expect(first.logs()).toContain("Resend refused an email with status 422");
    expect(first.logs()).not.toContain("refused@example.com");
    await first.crash();

    // Nothing was sent, so the next try is a new email with a new date.
    endWait(app);
    await startWithResend(env);
    await expect.poll(async () => (await sentToResend()).length).toBe(3);
    const [before, , after] = await sentToResend();
    expect(after!.body.to).toBe("refused@example.com");
    expect(after!.idempotencyKey).not.toBe(before!.idempotencyKey);
    expect(await saved(app)).toHaveLength(2);
  });

  test("nobody else is tried for now once Resend says there were too many emails", async ({
    browser,
    directory,
    startWithResend,
    sentToResend,
  }) => {
    const { app } = await prepare(browser, directory, [
      "jo@example.com",
      "sam@example.com",
    ]);
    for (const email of ["jo@example.com", "sam@example.com"]) {
      setLastSignIn(app, email, Date.now() - 84 * DAY);
    }
    const limited = await startWithResend({ FAKE_RESEND_STATUS: "429" });
    await expect.poll(limited.logs).toContain("status 429");
    await new Promise((resolve) => setTimeout(resolve, 2000));
    expect(await sentToResend()).toHaveLength(1);
  });

  test("an account can be deleted while a warning is being sent", async ({
    browser,
    directory,
    startWithResend,
    sentToResend,
  }) => {
    const { app, pages } = await prepare(browser, directory, ["jo@example.com"]);
    setLastSignIn(app, "jo@example.com", Date.now() - 84 * DAY);
    const running = await startWithResend({ FAKE_RESEND_DELAY: "4000" });
    await expect.poll(async () => (await sentToResend()).length).toBe(1);

    const [page] = pages as [Page];
    await page.goto(`${running.origin}${BASE_PATH}/settings`);
    await page.getByRole("button", { name: "Delete account" }).click();
    await page.getByRole("button", { name: "Delete permanently" }).click();
    await expect(
      page.getByRole("heading", { name: "Your account is deleted" }),
    ).toBeVisible({ timeout: 3000 });
    await new Promise((resolve) => setTimeout(resolve, 4500));
    expect(running.logs()).not.toContain("could not");
    expect(await foundInData(app.dataDir, ["jo@example.com"])).toEqual([]);
    expect(await sentToResend()).toHaveLength(1);
  });
});
