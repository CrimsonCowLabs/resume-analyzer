import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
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

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Gives each test an app of its own, because they move the clock and use up limits. */
const test = base.extend<{
  settings: Record<string, string>;
  app: RunningApp;
}>({
  settings: [{}, { option: true }],
  app: async ({ settings }, use) => {
    const app = await startApp(settings);
    await use(app);
    await app.stop();
  },
});

test("a visitor signs up by magic link", async ({ page, app }) => {
  await page.goto(app.origin + BASE_PATH);
  await page.getByRole("link", { name: "Sign in" }).click();
  await page.getByLabel("Email address").fill("jo@example.com");
  await page.getByRole("button", { name: "Email me a link" }).click();
  await expect(
    page.getByRole("heading", { name: "Check your email" }),
  ).toBeVisible();

  await openLink(page, await linkSentTo(app, "jo@example.com"));

  await expect(page).toHaveURL(`${app.origin}${BASE_PATH}/resume`);
  await expectSignedIn(page, "jo@example.com");
});

test("a User signs out, and signs back in to the same account", async ({
  page,
  app,
}) => {
  await signIn(page, app, "jo@example.com");
  await page.getByRole("button", { name: "Sign out" }).click();
  await expectSignedOut(page);
  await page.reload();
  await expectSignedOut(page);

  // The same address, written differently.
  await requestLink(page, app, "  JO@Example.com ");
  await openLink(page, await linkSentTo(app, "jo@example.com", 2));

  await expectSignedIn(page, "jo@example.com");
});

test("a copied session cookie stops working after signing out", async ({
  page,
  app,
}) => {
  await signIn(page, app, "jo@example.com");
  const cookies = await page.context().cookies(app.origin + BASE_PATH);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expectSignedOut(page);

  await page.context().addCookies(cookies);
  await page.goto(app.origin + BASE_PATH);

  await expectSignedOut(page);
});

test("opening a link doesn't use it up or send its token anywhere", async ({
  page,
  app,
  browser,
}) => {
  await requestLink(page, app, "jo@example.com");
  const link = await linkSentTo(app, "jo@example.com");
  const token = new URL(link).hash.slice(1);
  expect(token).not.toBe("");

  const scanner = await browser.newPage();
  const sent: string[] = [];
  scanner.on("request", (request) =>
    sent.push(request.url().split("#")[0] + JSON.stringify(request.headers())),
  );
  await scanner.goto(link, { waitUntil: "networkidle" });
  await expect(scanner.getByRole("button", { name: "Sign in" })).toBeVisible();
  await expectSignedOut(scanner);
  await scanner.close();
  expect(sent.join("\n")).not.toContain(token);

  await openLink(page, link);
  await expectSignedIn(page, "jo@example.com");
});

test("a used link says so and leads to a new one", async ({
  page,
  app,
  browser,
}) => {
  await requestLink(page, app, "jo@example.com");
  const link = await linkSentTo(app, "jo@example.com");
  await openLink(page, link);
  await expectSignedIn(page, "jo@example.com");

  const other = await (await browser.newContext()).newPage();
  await openLink(other, link);
  await expect(
    other.getByRole("heading", { name: "This link no longer works" }),
  ).toBeVisible();
  await expectSignedOut(other);

  await other.getByRole("link", { name: "Get a new link" }).click();
  await expect(other.getByLabel("Email address")).toBeVisible();
  await other.context().close();
});

test("a link works for 15 minutes", async ({ page, app }) => {
  await requestLink(page, app, "jo@example.com");
  const first = await linkSentTo(app, "jo@example.com");
  await app.advanceClock(16 * MINUTE);
  await openLink(page, first);
  await expect(
    page.getByRole("heading", { name: "This link no longer works" }),
  ).toBeVisible();

  await requestLink(page, app, "jo@example.com");
  const second = await linkSentTo(app, "jo@example.com", 2);
  await app.advanceClock(14 * MINUTE);
  await openLink(page, second);
  await expectSignedIn(page, "jo@example.com");
});

test("a link with no token or a made-up one is refused", async ({
  page,
  app,
}) => {
  for (const ending of ["", "#made-up"]) {
    await openLink(page, `${app.origin}${BASE_PATH}/sign-in/link${ending}`);
    await expect(
      page.getByRole("heading", { name: "This link no longer works" }),
    ).toBeVisible();
  }
});

test("a session ends 30 days after signing in, however much it is used", async ({
  page,
  app,
}) => {
  await signIn(page, app, "jo@example.com");

  for (const days of [10, 10, 9.9]) {
    await app.advanceClock(days * DAY);
    await page.reload();
    await expectSignedIn(page, "jo@example.com");
  }

  await app.advanceClock(0.2 * DAY);
  await page.reload();
  await expectSignedOut(page);
});

test("the session cookie is only for the app and hidden from scripts", async ({
  page,
  app,
}) => {
  await signIn(page, app, "jo@example.com");

  const cookies = await page.context().cookies(app.origin + BASE_PATH);
  expect(cookies).toHaveLength(1);
  expect(cookies[0]).toMatchObject({
    path: "/resumeanalyzer",
    domain: "localhost",
    httpOnly: true,
    sameSite: "Lax",
  });
  const days = (cookies[0]!.expires * 1000 - Date.now()) / DAY;
  expect(days).toBeGreaterThan(29.9);
  expect(days).toBeLessThanOrEqual(30);
});

test("accounts and last sign-in times are kept when the app restarts", async ({
  page,
}) => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "resume-analyzer-data-"));
  try {
    // No page shows the last sign-in time yet, so look where it is stored.
    const accounts = () => {
      const file = path.join(dataDir, "resume-analyzer.db");
      const db = new DatabaseSync(file, { readOnly: true });
      const rows = db.prepare("SELECT email, lastSignInAt FROM user").all();
      db.close();
      return rows.map(({ email, lastSignInAt }) => ({
        email,
        // Adding 0 turns -0 into 0.
        daysFromNow:
          Math.round((Date.parse(String(lastSignInAt)) - Date.now()) / DAY) + 0,
      }));
    };

    const before = await startApp({ DATA_DIR: dataDir });
    await signIn(page, before, "jo@example.com");
    await before.stop();
    expect(accounts()).toEqual([{ email: "jo@example.com", daysFromNow: 0 }]);

    const after = await startApp({ DATA_DIR: dataDir });
    await page.goto(after.origin + BASE_PATH);
    await expectSignedIn(page, "jo@example.com");
    await after.advanceClock(40 * DAY);
    await signIn(page, after, "jo@example.com");
    await after.stop();
    expect(accounts()).toEqual([{ email: "jo@example.com", daysFromNow: 40 }]);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("an address that isn't one is refused", async ({ page, app }) => {
  // The browser accepts this one, so the app has to refuse it.
  await requestLink(page, app, "jo@localhost");

  await expect(page.getByText("Enter a full email address")).toBeVisible();
  await expect(page.getByLabel("Email address")).toHaveValue("jo@localhost");
});

test("Better Auth's own endpoints can't be reached", async ({ app }) => {
  for (const [method, endpoint] of [
    ["POST", "sign-in/magic-link"],
    ["GET", "magic-link/verify?token=made-up"],
    ["GET", "get-session"],
    ["GET", "passkey/generate-authenticate-options"],
    ["POST", "passkey/verify-authentication"],
    ["GET", "passkey/list-user-passkeys"],
  ] as const) {
    const response = await fetch(
      `${app.origin}${BASE_PATH}/api/auth/${endpoint}`,
      { method },
    );
    expect(response.status).toBe(404);
  }
});

test("a request from another site, or from no site, is refused", async ({
  page,
  app,
}) => {
  await page.goto(`${app.origin}${BASE_PATH}/sign-in`);
  await page.getByLabel("Email address").fill("jo@example.com");
  const [real] = await Promise.all([
    page.waitForRequest((request) => request.method() === "POST"),
    page.getByRole("button", { name: "Email me a link" }).click(),
  ]);
  await linkSentTo(app, "jo@example.com");

  const { origin, ...headers } = await real.allHeaders();
  expect(origin).toBe(app.origin);
  const repeat = (extra: Record<string, string>) =>
    page.request.post(real.url(), {
      headers: {
        ...Object.fromEntries(
          Object.entries(headers).filter(([name]) => !name.startsWith(":")),
        ),
        ...extra,
      },
      data: real.postDataBuffer()!,
    });
  const forged: Record<string, string>[] = [
    {},
    { origin: "null" },
    { origin: "https://attacker.example.com" },
    {
      origin: "https://attacker.example.com",
      "x-forwarded-host": "attacker.example.com",
    },
  ];
  for (const extra of forged) {
    expect((await repeat(extra)).status()).toBe(500);
  }
  // Shows that only the origin made the difference.
  expect((await repeat({ origin: app.origin })).status()).toBe(200);
  await linkSentTo(app, "jo@example.com", 2);
});

test.describe("while signups are closed", () => {
  // An empty setting is what Compose passes when it isn't set.
  test.use({ settings: { SIGNUPS_OPEN: "" } });

  test("visitors are told, and get no account", async ({ page, app }) => {
    await requestLink(page, app, "new@example.com");

    await expect(page.getByText("Signups are closed")).toBeVisible();
    await expect(
      page.getByText("If new@example.com has an account"),
    ).toBeVisible();
    // Long enough for an email to have been written if there was one.
    await page.waitForTimeout(500);
    expect(await app.emailsTo("new@example.com")).toEqual([]);
  });
});

test("closing signups keeps out new people but not existing Users", async ({
  page,
}) => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "resume-analyzer-data-"));
  try {
    const open = await startApp({ DATA_DIR: dataDir });
    await signIn(page, open, "jo@example.com");
    await page.getByRole("button", { name: "Sign out" }).click();
    await expectSignedOut(page);
    await requestLink(page, open, "late@example.com");
    const late = new URL(await linkSentTo(open, "late@example.com"));
    await open.stop();

    const closed = await startApp({
      DATA_DIR: dataDir,
      SIGNUPS_OPEN: "false",
    });
    await openLink(page, closed.origin + late.pathname + late.hash);
    await expect(
      page.getByRole("heading", { name: "Signups are closed" }),
    ).toBeVisible();
    await expectSignedOut(page);

    await signIn(page, closed, "jo@example.com");
    await closed.stop();
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

const limited = "Too many links have been requested";
const sent = "Check your email";

test.describe("with a limit per email address", () => {
  test.use({
    settings: { LINKS_PER_EMAIL: "2", LINKS_WINDOW_MINUTES: "10" },
  });

  test("more links are refused until time has passed", async ({
    page,
    app,
  }) => {
    await requestLink(page, app, "jo@example.com");
    await expect(page.getByText(sent)).toBeVisible();
    await requestLink(page, app, "JO@example.com");
    await expect(page.getByText(sent)).toBeVisible();
    await requestLink(page, app, "jo@example.com");
    await expect(page.getByText(limited)).toBeVisible();

    await requestLink(page, app, "sam@example.com");
    await expect(page.getByText(sent)).toBeVisible();

    await app.advanceClock(11 * MINUTE);
    await requestLink(page, app, "jo@example.com");
    await expect(page.getByText(sent)).toBeVisible();
    await linkSentTo(app, "jo@example.com", 3);
  });
});

test.describe("with a limit of one link per client", () => {
  // The browser connects from this machine, so it plays the part of the proxy.
  const trusting = {
    LINKS_PER_CLIENT: "1",
    TRUSTED_PROXIES: "192.0.2.1, 127.0.0.0/8, ::1",
  };

  test.describe("behind the known proxy", () => {
    test.use({ settings: trusting });

    test("each address the proxy reports has its own limit", async ({
      page,
      app,
    }) => {
      let request = 0;
      const askFrom = async (address: string) => {
        await page.setExtraHTTPHeaders({ "CF-Connecting-IP": address });
        await requestLink(page, app, `person${++request}@example.com`);
        await expect(page.getByText(sent).or(page.getByText(limited))).toBeVisible();
        return page.getByText(sent).isVisible();
      };

      expect(await askFrom("203.0.113.1")).toBe(true);
      expect(await askFrom("203.0.113.1")).toBe(false);
      expect(await askFrom("::ffff:203.0.113.1")).toBe(false);
      expect(await askFrom("203.0.113.2")).toBe(true);
      // One IPv6 network, and then the one after it.
      expect(await askFrom("2001:db8:0:1::1")).toBe(true);
      expect(await askFrom("2001:db8:0:1:ffff::2")).toBe(false);
      expect(await askFrom("2001:db8:0:2::1")).toBe(true);
    });
  });

  test.describe("behind the known proxy with a chosen header", () => {
    test.use({ settings: { ...trusting, CLIENT_ADDRESS_HEADER: "X-Client" } });

    test("only that header counts", async ({ page, app }) => {
      const headers = { "X-Client": "203.0.113.1" };
      await page.setExtraHTTPHeaders(headers);
      await requestLink(page, app, "jo@example.com");
      await expect(page.getByText(sent)).toBeVisible();

      await page.setExtraHTTPHeaders({
        ...headers,
        "CF-Connecting-IP": "203.0.113.2",
        "X-Forwarded-For": "203.0.113.2",
      });
      await requestLink(page, app, "sam@example.com");
      await expect(page.getByText(limited)).toBeVisible();
    });
  });

  test.describe("reached by anyone else", () => {
    test.use({ settings: { ...trusting, TRUSTED_PROXIES: "192.0.2.1" } });

    test("made-up address headers are ignored", async ({ page, app }) => {
      await requestLink(page, app, "jo@example.com");
      await expect(page.getByText(sent)).toBeVisible();

      await page.setExtraHTTPHeaders({
        "CF-Connecting-IP": "203.0.113.2",
        "X-Forwarded-For": "203.0.113.2",
        "X-Real-IP": "203.0.113.2",
        Forwarded: "for=203.0.113.2",
      });
      await requestLink(page, app, "sam@example.com");
      await expect(page.getByText(limited)).toBeVisible();
      expect(app.logs()).toContain("add it to TRUSTED_PROXIES");
    });
  });
});
