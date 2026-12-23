import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Page, Request } from "@playwright/test";
import {
  addPasskey,
  Device,
  passkeyRow,
  removePasskey,
  submitPasskey,
  usePasskey,
} from "./support/passkeys";
import { expectSignedIn, expectSignedOut, signIn } from "./support/sign-in";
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
  device: Device;
}>({
  settings: [{}, { option: true }],
  app: async ({ settings }, use) => {
    const app = await startApp(settings);
    await use(app);
    await app.stop();
  },
  device: async ({ page }, use) => {
    await use(await Device.addTo(page));
  },
});

async function signOut(page: Page) {
  await page.getByRole("button", { name: "Sign out" }).click();
  await expectSignedOut(page);
}

async function withDataDir(work: (dataDir: string) => Promise<void>) {
  const dataDir = await mkdtemp(path.join(tmpdir(), "resume-analyzer-data-"));
  try {
    await work(dataDir);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
}

test("a User adds a passkey and signs in to the same account with it", async ({
  page,
  app,
  device,
}) => {
  await signIn(page, app, "jo@example.com");
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page).toHaveURL(`${app.origin}${BASE_PATH}/settings`);
  await expect(page.getByText("You have no passkeys")).toBeVisible();

  await addPasskey(page, app, "Work laptop");
  await expect(page.getByRole("status")).toContainText("Work laptop");
  expect(await device.passkeys()).toHaveLength(1);
  await signOut(page);

  await usePasskey(page, app);
  await expect(page).toHaveURL(`${app.origin}${BASE_PATH}/resume`);
  await expectSignedIn(page, "jo@example.com");
  // The same account, so the same passkey.
  await page.goto(`${app.origin}${BASE_PATH}/settings`);
  await expect(passkeyRow(page, "Work laptop")).toBeVisible();
  expect(await app.emailsTo("jo@example.com")).toHaveLength(1);
});

test("signing in with a passkey works while signups are closed, and updates the last sign-in time", async ({
  page,
  device,
}) => {
  await withDataDir(async (dataDir) => {
    // No page shows the last sign-in time yet, so look where it is stored.
    const daysSinceNow = () => {
      const db = new DatabaseSync(path.join(dataDir, "resume-analyzer.db"));
      const rows = db.prepare("SELECT lastSignInAt FROM user").all();
      db.close();
      return rows.map(({ lastSignInAt }) =>
        Math.abs(
          Math.round((Date.parse(String(lastSignInAt)) - Date.now()) / DAY),
        ),
      );
    };

    const open = await startApp({ DATA_DIR: dataDir });
    await signIn(page, open, "jo@example.com");
    await addPasskey(page, open, "Phone");
    await signOut(page);
    await open.stop();
    expect(daysSinceNow()).toEqual([0]);

    const closed = await startApp({
      DATA_DIR: dataDir,
      SIGNUPS_OPEN: "false",
    });
    await closed.advanceClock(40 * DAY);
    await usePasskey(page, closed);
    await expectSignedIn(page, "jo@example.com");
    await closed.stop();
    expect(daysSinceNow()).toEqual([40]);
    expect(await device.passkeys()).toHaveLength(1);
  });
});

test("a removed passkey no longer works, and its User can still sign in by magic link", async ({
  page,
  app,
  device,
  browser,
}) => {
  await signIn(page, app, "jo@example.com");
  await addPasskey(page, app, "Phone");
  const elsewhere = await (await browser.newContext()).newPage();
  await signIn(elsewhere, app, "jo@example.com");

  await page.goto(`${app.origin}${BASE_PATH}/settings`);
  await page.getByRole("button", { name: "Remove Phone" }).click();
  const dialog = page.getByRole("dialog", { name: "Remove “Phone”?" });
  await expect(dialog).toContainText("signed out on every device except this");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.reload();
  await expect(passkeyRow(page, "Phone")).toBeVisible();

  await removePasskey(page, "Phone");
  await expect(page.getByRole("status")).toContainText("no longer signs you in");
  await expect(page.getByRole("heading", { name: "Passkeys" })).toBeFocused();
  await expect(page.getByText("You have no passkeys")).toBeVisible();

  // Any other device might be the one that was lost.
  await elsewhere.reload();
  await expectSignedOut(elsewhere);
  await elsewhere.context().close();
  await page.reload();
  await expectSignedIn(page, "jo@example.com");

  await signOut(page);
  expect(await device.passkeys()).toHaveLength(1);
  await usePasskey(page, app);
  await expect(page.getByText("doesn’t work here any more")).toBeVisible();
  await expectSignedOut(page);
  await signIn(page, app, "jo@example.com");
});

test("a User renames a passkey, and its name is shown exactly as written", async ({
  page,
  app,
  device,
}) => {
  await signIn(page, app, "jo@example.com");
  await submitPasskey(page, app, "   ");
  await expect(page.getByText("Enter a name of up to 60")).toBeVisible();
  // The device wasn't asked for anything.
  expect(await device.passkeys()).toHaveLength(0);
  await addPasskey(page, app, "Phone");

  const odd = '<img src="x"> & “Jo’s”';
  await rename(page, "Phone", odd);
  await expect(passkeyRow(page, "Phone")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: `Rename ${odd}` }),
  ).toBeFocused();

  await submitNewName(page, odd, "  ");
  await expect(page.getByText("Enter a name of up to 60")).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();

  // The field stops at the limit, so go round it.
  await page.getByRole("button", { name: `Rename ${odd}` }).click();
  await page
    .getByLabel("New name")
    .evaluate((input) => input.removeAttribute("maxlength"));
  await page.getByLabel("New name").fill("x".repeat(61));
  await page.getByRole("button", { name: "Save name" }).click();
  await expect(page.getByText("Enter a name of up to 60")).toBeVisible();

  await page.reload();
  await expect(passkeyRow(page, odd)).toBeVisible();
});

test("a device that already has a passkey is told so", async ({
  page,
  app,
  device,
}) => {
  await signIn(page, app, "jo@example.com");
  await addPasskey(page, app, "Phone");

  await submitPasskey(page, app, "Phone again");

  await expect(page.getByText("already has a passkey")).toBeVisible();
  await expect(page.getByLabel("Name for a new passkey")).toHaveValue(
    "Phone again",
  );
  await expect(passkeyRow(page, "Phone again")).toHaveCount(0);
  expect(await device.passkeys()).toHaveLength(1);
});

test("a passkey prompt that goes unanswered can be tried again", async ({
  page,
  app,
  device,
}) => {
  await signIn(page, app, "jo@example.com");
  await device.recognisePerson(false);
  await submitPasskey(page, app, "Phone");
  await expect(page.getByText("No passkey was added")).toBeVisible();
  await device.recognisePerson(true);
  await page.getByRole("button", { name: "Add a passkey" }).click();
  await expect(passkeyRow(page, "Phone")).toBeVisible();
  await signOut(page);

  await device.recognisePerson(false);
  await usePasskey(page, app);
  await expect(page.getByText("No passkey was used")).toBeVisible();
  await device.recognisePerson(true);
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expectSignedIn(page, "jo@example.com");
});

test("a device that didn't check who is using it is refused", async ({
  page,
  app,
  device,
}) => {
  await signIn(page, app, "jo@example.com");
  await addPasskey(page, app, "Phone");
  await signOut(page);

  await device.recognisePerson(false);
  await page.addInitScript(() => {
    const get = navigator.credentials.get.bind(navigator.credentials);
    navigator.credentials.get = (options) => {
      options!.publicKey!.userVerification = "discouraged";
      return get(options);
    };
  });
  await usePasskey(page, app);

  await expect(page.getByText("couldn’t sign you in")).toBeVisible();
  await expectSignedOut(page);
});

test("adding a passkey needs a sign-in from the last day", async ({
  page,
  app,
  device,
}) => {
  await signIn(page, app, "jo@example.com");
  await app.advanceClock(1.1 * DAY);
  await submitPasskey(page, app, "Phone");
  await expect(page.getByText("within a day of signing in")).toBeVisible();
  expect(await device.passkeys()).toHaveLength(0);

  await page.getByRole("button", { name: "sign in again" }).click();
  await expect(page).toHaveURL(`${app.origin}${BASE_PATH}/sign-in`);
  await signIn(page, app, "jo@example.com");
  await addPasskey(page, app, "Phone");
});

/** Waits for the next server action while `work` runs, and returns the last one. */
async function lastPost(page: Page, work: () => Promise<void>) {
  const posts: Request[] = [];
  const record = (request: Request) => {
    if (request.method() === "POST") posts.push(request);
  };
  page.on("request", record);
  await work();
  page.off("request", record);
  return posts.at(-1)!;
}

/** Sends a request again, with some headers and part of its body changed. */
async function repeat(
  page: Page,
  request: Request,
  {
    headers = {},
    replace = ["", ""],
  }: { headers?: Record<string, string>; replace?: [string, string] },
) {
  const original = Object.entries(await request.allHeaders()).filter(
    ([name]) => !name.startsWith(":") && name !== "content-length",
  );
  const body = request.postDataBuffer()!.toString("latin1");
  return page.request.post(request.url(), {
    headers: { ...Object.fromEntries(original), ...headers },
    data: Buffer.from(body.replace(...replace), "latin1"),
    maxRedirects: 0,
  });
}

test("what a passkey signs works once", async ({ page, app, device }) => {
  await signIn(page, app, "jo@example.com");
  await addPasskey(page, app, "Phone");
  await signOut(page);
  expect(await device.passkeys()).toHaveLength(1);

  const finish = await lastPost(page, async () => {
    await usePasskey(page, app);
    await expectSignedIn(page, "jo@example.com");
  });
  // The original cookies are sent too, the challenge's among them.
  expect((await finish.allHeaders()).cookie).toContain("passkey_challenge");
  await signOut(page);

  const again = await repeat(page, finish, {});
  expect(again.status()).toBe(200);
  expect(await again.text()).toContain('"failed"');
  await page.goto(app.origin + BASE_PATH);
  await expectSignedOut(page);
});

test("a passkey prompt can be answered for 5 minutes", async ({
  page,
  app,
  device,
}) => {
  await signIn(page, app, "jo@example.com");
  await addPasskey(page, app, "Phone");
  await signOut(page);
  expect(await device.passkeys()).toHaveLength(1);

  // Holds each prompt until the test has moved the clock.
  await page.exposeFunction("beforePrompt", () => app.advanceClock(wait));
  await page.addInitScript(() => {
    const get = navigator.credentials.get.bind(navigator.credentials);
    navigator.credentials.get = async (options) => {
      await (window as unknown as { beforePrompt(): Promise<void> })
        .beforePrompt();
      return get(options);
    };
  });
  let wait = 6 * MINUTE;
  await usePasskey(page, app);
  await expect(page.getByText("couldn’t sign you in")).toBeVisible();

  wait = 4 * MINUTE;
  await usePasskey(page, app);
  await expectSignedIn(page, "jo@example.com");
});

test("the cookie for a passkey prompt is only for the app, hidden from scripts and brief", async ({
  page,
  app,
}) => {
  await page.goto(`${app.origin}${BASE_PATH}/sign-in`);
  // With no device to answer, the browser gives up or waits. Either will do.
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  const cookies = () => page.context().cookies(app.origin + BASE_PATH);
  await expect.poll(async () => (await cookies()).length).toBe(1);

  const [cookie] = await cookies();
  expect(cookie).toMatchObject({
    path: "/resumeanalyzer",
    httpOnly: true,
    sameSite: "Lax",
  });
  const minutes = (cookie!.expires * 1000 - Date.now()) / MINUTE;
  expect(minutes).toBeGreaterThan(4);
  expect(minutes).toBeLessThanOrEqual(5);
});

test("a User can't see, rename or remove someone else's passkey", async ({
  page,
  app,
  device,
  browser,
}) => {
  const other = await (await browser.newContext()).newPage();
  await Device.addTo(other);
  await signIn(other, app, "sam@example.com");
  await addPasskey(other, app, "Sam’s phone");
  const samsId = passkeyId(
    await lastPost(other, () => rename(other, "Sam’s phone", "Sam’s tablet")),
  );

  await signIn(page, app, "jo@example.com");
  await addPasskey(page, app, "Jo’s phone");
  expect(await device.passkeys()).toHaveLength(1);
  await expect(page.getByText("Sam’s")).toHaveCount(0);
  const renaming = await lastPost(page, () =>
    rename(page, "Jo’s phone", "Jo’s tablet"),
  );
  const josId = passkeyId(renaming);
  expect(samsId).not.toBe(josId);

  // Someone else's looks the same as one that doesn't exist.
  for (const id of [samsId, "made-up"]) {
    const answer = await repeat(page, renaming, { replace: [josId, id] });
    expect(answer.status()).toBe(200);
    expect(await answer.text()).toContain('"not-found"');
  }
  const removing = await lastPost(page, () => removePasskey(page, "Jo’s tablet"));
  for (const id of [samsId, "made-up"]) {
    const answer = await repeat(page, removing, { replace: [josId, id] });
    expect(answer.status()).toBe(200);
  }

  await other.reload();
  await expectSignedIn(other, "sam@example.com");
  await expect(passkeyRow(other, "Sam’s tablet")).toBeVisible();
  await other.context().close();
});

async function submitNewName(page: Page, from: string, to: string) {
  await page.getByRole("button", { name: `Rename ${from}` }).click();
  await expect(page.getByLabel("New name")).toBeFocused();
  await page.getByLabel("New name").fill(to);
  await page.getByRole("button", { name: "Save name" }).click();
}

async function rename(page: Page, from: string, to: string) {
  await submitNewName(page, from, to);
  await expect(passkeyRow(page, to)).toBeVisible();
}

/** The id in a request to rename a passkey. */
function passkeyId(request: Request): string {
  const id = /name="\w*id"\r\n\r\n([^\r]+)/.exec(request.postData() ?? "")?.[1];
  if (!id) throw new Error("The request has no passkey id.");
  return id;
}

test("another site can't add, rename, remove or use a passkey for a visitor", async ({
  page,
  app,
  device,
}) => {
  await signIn(page, app, "jo@example.com");
  const requests = [
    await lastPost(page, () => addPasskey(page, app, "Phone")),
    await lastPost(page, () => rename(page, "Phone", "Tablet")),
  ];
  await signOut(page);
  requests.push(
    await lastPost(page, async () => {
      await usePasskey(page, app);
      await expectSignedIn(page, "jo@example.com");
    }),
  );
  await page.goto(`${app.origin}${BASE_PATH}/settings`);
  requests.push(await lastPost(page, () => removePasskey(page, "Tablet")));
  expect(await device.passkeys()).toHaveLength(1);

  for (const request of requests) {
    for (const origin of ["null", "https://attacker.example.com"]) {
      const answer = await repeat(page, request, { headers: { origin } });
      expect(answer.status()).toBe(500);
    }
  }
});

test("a passkey that belongs to one User can't be added by another", async ({
  page,
  app,
  device,
  browser,
}) => {
  await signIn(page, app, "jo@example.com");
  await addPasskey(page, app, "Jo’s phone");
  await signOut(page);
  const josId = Buffer.from((await device.passkeys())[0]!.credentialId, "base64");

  // Sam's browser claims that the passkey it has just made is Jo's.
  const other = await (await browser.newContext()).newPage();
  await Device.addTo(other);
  await signIn(other, app, "sam@example.com");
  await other.addInitScript((id) => {
    const create = navigator.credentials.create.bind(navigator.credentials);
    navigator.credentials.create = async (options) => {
      const made = (await create(options)) as PublicKeyCredential;
      const response = made.response as AuthenticatorAttestationResponse;
      const attestation = new Uint8Array(response.attestationObject.slice(0));
      const own = new Uint8Array(made.rawId);
      const start = attestation.findIndex((_, at) =>
        own.every((byte, index) => attestation[at + index] === byte),
      );
      if (start < 0 || own.length !== id.length) throw new Error("Can't forge");
      attestation.set(id, start);
      const encoded = btoa(String.fromCharCode(...id))
        .replaceAll("+", "-")
        .replaceAll("/", "_")
        .replaceAll("=", "");
      return {
        id: encoded,
        rawId: new Uint8Array(id).buffer,
        type: made.type,
        response: {
          attestationObject: attestation.buffer,
          clientDataJSON: response.clientDataJSON,
        },
        getClientExtensionResults: () => ({}),
      } as unknown as Credential;
    };
  }, [...josId]);
  await submitPasskey(other, app, "Stolen");
  await expect(other.getByText("the passkey wasn’t added")).toBeVisible();
  await other.reload();
  await expect(other.getByText("You have no passkeys")).toBeVisible();
  await other.context().close();

  await usePasskey(page, app);
  await expectSignedIn(page, "jo@example.com");
});

test("a visitor who isn't signed in is sent from settings to sign in", async ({
  page,
  app,
}) => {
  await page.goto(`${app.origin}${BASE_PATH}/settings`);
  await expect(page).toHaveURL(`${app.origin}${BASE_PATH}/sign-in`);
});

test("a browser without passkeys is offered magic link sign-in", async ({
  page,
  app,
}) => {
  await page.addInitScript(() => {
    delete (window as { PublicKeyCredential?: unknown }).PublicKeyCredential;
  });
  await page.goto(`${app.origin}${BASE_PATH}/sign-in`);
  await expect(page.getByText("doesn’t support passkeys")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Sign in with a passkey" }),
  ).toHaveCount(0);

  await signIn(page, app, "jo@example.com");
  await page.goto(`${app.origin}${BASE_PATH}/settings`);
  await expect(page.getByText("doesn’t support passkeys")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add a passkey" })).toHaveCount(
    0,
  );
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("the sign-in page says that passkeys need it", async ({ page, app }) => {
    await page.goto(`${app.origin}${BASE_PATH}/sign-in`);
    // Playwright's getByText never looks inside noscript.
    await expect(page.locator("noscript p")).toBeVisible();
    await expect(page.locator("noscript p")).toContainText(
      "Passkeys need JavaScript",
    );
    await expect(
      page.getByRole("button", { name: "Sign in with a passkey" }),
    ).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "Email me a link" }),
    ).toBeEnabled();
  });

  test("settings lists passkeys and says that changing them needs it", async ({
    page,
    app,
    browser,
  }) => {
    const scripted = await browser.newContext({ javaScriptEnabled: true });
    const other = await scripted.newPage();
    await Device.addTo(other);
    await signIn(other, app, "jo@example.com");
    await addPasskey(other, app, "Phone");
    await page.context().addCookies(await scripted.cookies());
    await scripted.close();

    await page.goto(`${app.origin}${BASE_PATH}/settings`);
    await expect(passkeyRow(page, "Phone")).toBeVisible();
    await expect(page.locator("noscript p")).toContainText(
      "Turn on JavaScript",
    );
    for (const name of ["Rename Phone", "Remove Phone", "Add a passkey"]) {
      await expect(page.getByRole("button", { name })).toBeDisabled();
    }
  });
});

test.describe("with a limit of two tries", () => {
  test.use({
    settings: {
      PASSKEY_TRIES_PER_CLIENT: "2",
      PASSKEY_TRIES_WINDOW_MINUTES: "10",
    },
  });

  test("more are refused until time has passed", async ({
    page,
    app,
    device,
  }) => {
    await signIn(page, app, "jo@example.com");
    await addPasskey(page, app, "Phone");
    await submitPasskey(page, app, "Tablet");
    await expect(page.getByText("already has a passkey")).toBeVisible();
    await submitPasskey(page, app, "Tablet");
    await expect(page.getByText("tried to add too many passkeys")).toBeVisible();
    await signOut(page);

    await device.recognisePerson(false);
    for (const answer of [
      "No passkey was used",
      "No passkey was used",
      "tried too many times",
    ]) {
      await usePasskey(page, app);
      await expect(page.getByText(answer)).toBeVisible();
    }

    await device.recognisePerson(true);
    await app.advanceClock(11 * MINUTE);
    await usePasskey(page, app);
    await expectSignedIn(page, "jo@example.com");
  });
});

test("an app from before passkeys keeps its accounts when it is upgraded", async ({
  page,
  device,
}) => {
  await withDataDir(async (dataDir) => {
    const before = await startApp({ DATA_DIR: dataDir });
    await signIn(page, before, "jo@example.com");
    await before.stop();
    // What the database was like then.
    const db = new DatabaseSync(path.join(dataDir, "resume-analyzer.db"));
    db.exec("DROP TABLE passkey; PRAGMA user_version = 2;");
    db.close();

    const after = await startApp({ DATA_DIR: dataDir });
    await page.goto(after.origin + BASE_PATH);
    await expectSignedIn(page, "jo@example.com");
    await addPasskey(page, after, "Phone");
    expect(await device.passkeys()).toHaveLength(1);
    await after.stop();
  });
});

for (const [origin, domain] of [
  ["https://example.com", ""],
  ["https://app.example.com", "example.com"],
] as const) {
  test(`passkeys for ${origin} belong to example.com`, async ({ page }) => {
    const app = await startApp({
      PUBLIC_ORIGIN: origin,
      PASSKEY_DOMAIN: domain,
      TEST_SUPPORT_DIR: "",
      RESEND_API_KEY: "made-up-key",
      EMAIL_FROM: "links@example.com",
    });
    // Plays the part of the proxy that visitors reach at the public address.
    await page.route(`${origin}/**`, async (route) => {
      const request = route.request();
      const response = await route.fetch({
        url: request.url().replace(origin, app.origin),
        headers: {
          ...(await request.allHeaders()),
          host: new URL(origin).host,
        },
      });
      await route.fulfill({ response });
    });
    await page.addInitScript(() => {
      navigator.credentials.get = async (options) => {
        console.log(`Asked for ${options?.publicKey?.rpId}`);
        return null;
      };
    });

    await page.goto(`${origin}${BASE_PATH}/sign-in`);
    const asked = page.waitForEvent("console", (message) =>
      message.text().startsWith("Asked for"),
    );
    await page.getByRole("button", { name: "Sign in with a passkey" }).click();

    expect((await asked).text()).toBe("Asked for example.com");
    await app.stop();
  });
}
