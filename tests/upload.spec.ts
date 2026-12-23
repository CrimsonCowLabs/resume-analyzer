import { existsSync, readFileSync } from "node:fs";
import { copyFile, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Browser, Page } from "@playwright/test";
import { drawPdf, drawResume } from "./support/draw-resume";
import { fontReading, lines, plainResume, png, rawPdf } from "./support/raw-pdf";
import { expectSignedOut, signIn } from "./support/sign-in";
import {
  BASE_PATH,
  expect,
  startApp,
  test as base,
  type RunningApp,
} from "./support/test";
import { expectResume, fixture, post, upload } from "./support/upload";

const MB = 1024 * 1024;
const RESUME = `${BASE_PATH}/resume`;

/** Gives each test an app of its own, because they use up limits. */
const test = base.extend<{ settings: Record<string, string>; app: RunningApp }>(
  {
    settings: [{}, { option: true }],
    app: async ({ settings }, use) => {
      const app = await startApp(settings);
      await use(app);
      await app.stop();
    },
  },
);

/** Signs someone in, in a browser session of their own. */
async function newUser(browser: Browser, app: RunningApp, email: string) {
  const page = await (await browser.newContext()).newPage();
  await signIn(page, app, email);
  return page;
}

const expectUploadPage = (page: Page) =>
  expect(
    page.getByRole("heading", { level: 1, name: "Upload your Resume" }),
  ).toBeVisible();

const pdfUrlOn = (page: Page) =>
  page
    .waitForResponse((response) => response.url().endsWith("/pdf"))
    .then((response) => response.url());

const savedDirectories = (app: RunningApp) =>
  readdir(path.join(app.dataDir, "resumes"));

test("a User uploads a Resume, sees its Analysis, and finds it at the next sign-in", async ({
  page,
  app,
}) => {
  await signIn(page, app, "jo@example.com");
  await expectUploadPage(page);
  const main = page.getByRole("main");
  for (const limit of [
    "PDF files only",
    "Up to 5 MB",
    "Up to 10 pages",
    "No password protection",
  ]) {
    await expect(main.getByText(limit)).toBeVisible();
  }

  // Holds the upload back, to see what is shown in the meantime.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/resume/upload", async (route) => {
    await held;
    await route.continue();
  });
  await upload(page, fixture("no-email"));
  await expect(page.getByRole("status")).toHaveText(
    "Step 1 of 2: uploading your Resume",
  );
  await expect(
    page.getByRole("button", { name: "Upload and analyse" }),
  ).toBeDisabled();
  release();

  await expect(
    page.getByRole("heading", { name: "No email address found" }),
  ).toBeVisible();
  await expect(page.getByText("You can have one Resume at a time")).toBeVisible();
  await expectResume(page, "Jo Sample");
  // "Loading the PDF" gives way to nothing once every page has been drawn.
  await expect(page.getByRole("status").filter({ hasText: "Loading" })).toBeHidden();
  await expect(page.getByRole("alert").filter({ hasText: "PDF" })).toBeHidden();

  await page.getByRole("button", { name: "Sign out" }).click();
  await expectSignedOut(page);
  await signIn(page, app, "jo@example.com");
  await expectResume(page, "Jo Sample");
});

test("the Parsed Profile marks uncertain fields, and links in it can't be clicked", async ({
  page,
  app,
}) => {
  const pdf = await drawPdf((doc) =>
    drawResume(doc, {
      contact: ["Phone: 555-0199", "jo @example.com", "https://example.com/jo"],
    }),
  );
  await signIn(page, app, "jo@example.com");
  await upload(page, {
    name: "resume.pdf",
    mimeType: "application/pdf",
    buffer: pdf,
  });

  // The most severe come first, whatever order the rules run in.
  await expect(
    page.getByRole("tabpanel").getByRole("listitem").getByRole("heading"),
  ).toHaveText([
    "Email address may not be recognised",
    "Phone number may not be recognised",
  ]);
  await page.getByRole("tab", { name: "Parsed Profile" }).click();
  const panel = page.getByRole("tabpanel");
  await expect(
    page.getByRole("region", { name: "Contact details" }).getByRole("definition"),
  ).toHaveText([
    "Found Jo Sample",
    /^Uncertain jo @example\.com It has a space/,
    /^Uncertain 555-0199 It is too short/,
    "Missing",
    "Found https://example.com/jo",
  ]);
  await expect(panel.getByRole("link")).toHaveCount(0);
});

test("every kind of Finding about contact details can be saved", async ({
  page,
  app,
}) => {
  await signIn(page, app, "jo@example.com");
  await upload(page, fixture("several-problems"));

  await expect(
    page.getByRole("tabpanel").getByRole("listitem").getByRole("heading"),
  ).toHaveText([
    "No email address found",
    "No name found",
    "No phone number found",
    "Link address is not written out",
    "Contact details are in the page margin",
  ]);
});

test("every kind of Finding about unreadable and hidden text can be saved", async ({
  page,
  app,
  browser,
}) => {
  const GARBLED = "\uE001\uE002\uE003 \uE004\uE005\uE006 \uE007\uE008\uE009";
  const garbled = fontReading(GARBLED);
  const icon = fontReading("\uF095");
  await signIn(page, app, "jo@example.com");
  await upload(page, {
    name: "resume.pdf",
    mimeType: "application/pdf",
    buffer: rawPdf({
      content: [
        plainResume,
        lines([garbled.show(GARBLED)], "G", 500),
        lines([icon.show("\uF095")], "I", 480),
        // White on white, and an image with a pixel for each point.
        "1 g",
        lines(["(managed Kubernetes) Tj"], "F", 460),
        `q 490 0 0 380 60 40 cm BI /W 490 /H 380 /BPC 1 /CS /G ID ${"\xaa".repeat(62 * 380)} EI Q`,
      ].join("\n"),
      fonts: { G: garbled.font, I: icon.font },
    }),
  });
  for (const title of [
    "Text comes out as garbled characters",
    "Hidden text",
    "Large image that may contain text",
    "Icons or symbols come out as stray characters",
  ]) {
    await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
    await page.getByRole("button", { name: `page 1: ${title}` }).click();
    await expect(page.getByTestId("highlight")).toBeVisible();
  }

  const second = await newUser(browser, app, "sam@example.com");
  await upload(second, {
    name: "scan.pdf",
    mimeType: "application/pdf",
    buffer: await drawPdf((doc) =>
      doc.image(png(850, 1100), 0, 0, { width: 612, height: 792 }),
    ),
  });
  await expect(second.getByRole("heading", { name: "No readable text" })).toBeVisible();
  await expect(second.getByRole("tab", { name: "Findings (1)" })).toBeVisible();
  await second.getByRole("button", { name: /Highlight in the PDF/ }).click();
  await expect(second.getByTestId("highlight")).toBeVisible();
  await second.context().close();
});

test("Findings about work and a resume in another language can be saved", async ({
  page,
  app,
  browser,
}) => {
  const uploadBody = async (page: Page, email: string, body: string[]) => {
    await signIn(page, app, email);
    await upload(page, {
      name: "resume.pdf",
      mimeType: "application/pdf",
      buffer: await drawPdf((doc) => drawResume(doc, { body })),
    });
  };
  await uploadBody(page, "jo@example.com", [
    "Experience",
    "Warehouse Lead, Example Goods",
    "Hobbies",
    "Chess",
  ]);
  const findings = (page: Page) =>
    page.getByRole("tabpanel").getByRole("listitem").getByRole("heading");
  await expect(findings(page)).toHaveText(["Job dates are missing or unreadable"]);
  await page.getByRole("button", { name: /Highlight in the PDF/ }).click();
  await expect(page.getByTestId("highlight")).toBeVisible();
  await page.getByRole("tab", { name: "Parsed Profile" }).click();
  await expect(
    page.getByRole("region", { name: "Other sections" }).getByRole("definition"),
  ).toHaveText("Found Chess");
  await expect(page.getByRole("region", { name: "Skills" })).toContainText(
    "Missing No skills under a heading that we recognise.",
  );

  const other = await (await browser.newContext()).newPage();
  await uploadBody(other, "sam@example.com", ["Where I have been", "Example Goods"]);
  await expect(findings(other)).toHaveText([
    "No work, education or skills heading recognised",
  ]);

  const spanish = await (await browser.newContext()).newPage();
  await uploadBody(spanish, "ana@example.com", [
    "Experiencia",
    "Gestión del equipo de noche y de las entregas para los clientes",
    "Educación",
  ]);
  await expect(
    spanish.getByRole("region", { name: "This resume doesn’t seem to be in English" }),
  ).toContainText("the Parsed Profile may be wrong");
  await expect(
    spanish.getByRole("heading", { name: "No problems found" }),
  ).toBeVisible();
  await spanish.getByRole("tab", { name: "Extracted Text" }).click();
  await expect(spanish.getByRole("tabpanel")).toContainText("Experiencia");
});

test("an Analysis from before the Parsed Profile still opens if it can't be made again", async ({
  page,
  app,
}) => {
  await signIn(page, app, "jo@example.com");
  await upload(page, fixture("no-email"));
  await expectResume(page, "Jo Sample");
  const [saved] = await savedDirectories(app);
  const file = path.join(app.dataDir, "resumes", saved!, "analysis.json");
  const analysis = JSON.parse(readFileSync(file, "utf8"));
  delete analysis.seemsEnglish;
  await copyFile(fixture("damaged"), path.join(path.dirname(file), "resume.pdf"));

  // The next version had only contact details in it.
  const { contact } = analysis.parsedProfile;
  await writeFile(
    file,
    JSON.stringify({ ...analysis, parsedProfile: { contact }, rulesVersion: 2 }),
  );
  await page.reload();
  await expect(page.getByText("This Analysis may be out of date.")).toBeVisible();
  await page.getByRole("tab", { name: "Parsed Profile" }).click();
  await expect(page.getByRole("tabpanel")).toContainText("Found Jo Sample");
  await expect(page.getByRole("tabpanel")).toContainText(
    "made before we added work, education and skills",
  );

  delete analysis.parsedProfile;
  await writeFile(file, JSON.stringify({ ...analysis, rulesVersion: 1 }));
  await page.reload();

  await expect(
    page.getByRole("heading", { name: "No email address found" }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Parsed Profile" }).click();
  await expect(page.getByRole("tabpanel")).toContainText(
    "made before we added the Parsed Profile",
  );
});

test("a Resume is kept when the app restarts, and leftovers are removed", async ({
  page,
  app,
}) => {
  await signIn(page, app, "jo@example.com");
  await upload(page, fixture("clean-resume"));
  await expectResume(page, "Jo Sample");
  const resumes = path.join(app.dataDir, "resumes");
  const saved = await readdir(resumes);

  // What a stop halfway through saving leaves behind.
  await app.crash();
  await mkdir(path.join(resumes, "unfinished"));
  await writeFile(path.join(resumes, "unfinished", "resume.pdf"), "%PDF-");

  const restarted = await startApp({ DATA_DIR: app.dataDir });
  try {
    expect(await readdir(resumes)).toEqual(saved);
    await page.goto(restarted.origin + RESUME);
    await expectResume(page, "Jo Sample");

    // As after a damaged disk, or a restored backup, which leaves Resumes out.
    await restarted.crash();
    await rm(path.join(resumes, saved[0]!, "analysis.json"));
  } finally {
    await restarted.stop();
  }
  const restored = await startApp({ DATA_DIR: app.dataDir });
  try {
    await page.goto(restored.origin + RESUME);
    await upload(page, fixture("clean-resume"));
    await expectResume(page, "Jo Sample");
  } finally {
    await restored.stop();
  }
});

test("each file that can't be used gets its own message, and nothing is kept", async ({
  page,
  app,
}) => {
  await signIn(page, app, "jo@example.com");
  for (const [file, message] of [
    [fixture("not-a-pdf"), "This isn’t a PDF"],
    [fixture("damaged"), "This PDF is damaged"],
    [fixture("password-protected"), "This PDF is password-protected"],
    [fixture("eleven-pages"), "This PDF has more than 10 pages"],
    [
      {
        name: "large.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.alloc(5 * MB + 1),
      },
      "This file is larger than 5 MB",
    ],
  ] as const) {
    await upload(page, file);
    await expect(page.getByRole("main").getByRole("alert")).toContainText(
      message,
    );
  }
  expect(await savedDirectories(app)).toEqual([]);

  // What matters is what is in the file, not its name or type. This one is as
  // large as a file may be.
  const pdf = readFileSync(fixture("ten-pages"));
  await upload(page, {
    name: "resume.txt",
    mimeType: "text/plain",
    buffer: Buffer.concat([pdf, Buffer.alloc(5 * MB - pdf.length, "\n")]),
  });
  await expectResume(page, "Page 10");
});

test("choosing no file says so", async ({ page, app }) => {
  await signIn(page, app, "jo@example.com");
  await page.getByRole("button", { name: "Upload and analyse" }).click();

  await expect(page.getByText("Choose a PDF first.")).toBeVisible();
});

test("the app stops reading a body that is too large", async ({
  page,
  app,
}) => {
  await signIn(page, app, "jo@example.com");
  expect(await post(page, app.origin, Buffer.alloc(5 * MB + 1))).toEqual({
    status: 413,
    text: '{"problem":"too-large"}',
  });

  // This one doesn't say how long it is, and would never end.
  const cookies = await page.context().cookies(app.origin + BASE_PATH);
  const status = await new Promise((resolve, reject) => {
    const endless = request(`${app.origin}${RESUME}/upload`, {
      method: "POST",
      headers: {
        origin: app.origin,
        cookie: cookies.map(({ name, value }) => `${name}=${value}`).join("; "),
      },
    });
    const send = () => {
      while (!endless.destroyed && endless.write(Buffer.alloc(64 * 1024)));
    };
    endless.on("drain", send);
    endless.on("response", (response) => {
      resolve(response.statusCode);
      endless.destroy();
    });
    endless.on("error", reject);
    send();
  });
  expect(status).toBe(413);

  // Neither of them holds up the next one.
  expect((await post(page, app.origin)).status).toBe(200);
});

test("a connection lost during an upload doesn't hold up the next one", async ({
  page,
  app,
}) => {
  await signIn(page, app, "jo@example.com");
  const [cookie] = await page.context().cookies(app.origin + BASE_PATH);
  await new Promise<void>((resolve) => {
    const cutOff = request(`${app.origin}${RESUME}/upload`, {
      method: "POST",
      headers: {
        origin: app.origin,
        cookie: `${cookie!.name}=${cookie!.value}`,
        "content-length": 1000,
      },
    });
    cutOff.on("error", () => {});
    cutOff.on("close", resolve);
    cutOff.write("%PDF-");
    // Waits until the app is reading it, when others are refused. These aren't
    // PDFs, so that one which gets in first saves nothing.
    const other = Buffer.from("not a PDF");
    void expect
      .poll(async () => (await post(page, app.origin, other)).status)
      .toBe(409)
      .finally(() => cutOff.destroy());
  });

  await expect
    .poll(async () => (await post(page, app.origin)).text.trim())
    .toBe("{}");
});

test("only its owner can open a Resume", async ({ page, app, browser }) => {
  await signIn(page, app, "jo@example.com");
  await upload(page, fixture("clean-resume"));
  const url = await pdfUrlOn(page);
  await expectResume(page, "jo@example.com");

  const own = await page.request.get(url);
  expect(own.status()).toBe(200);
  expect(await own.body()).toEqual(readFileSync(fixture("clean-resume")));
  expect(own.headers()).toMatchObject({
    "content-type": "application/pdf",
    "content-disposition": 'attachment; filename="resume.pdf"',
    "cache-control": "private, no-store",
    "content-security-policy":
      "default-src 'none'; frame-ancestors 'none'; sandbox",
    "cross-origin-resource-policy": "same-origin",
    "x-content-type-options": "nosniff",
  });

  const other = await newUser(browser, app, "sam@example.com");
  await expectUploadPage(other);
  await upload(other, fixture("ten-pages"));
  await expectResume(other, "Page 1");
  await expect(other.getByRole("tabpanel")).not.toContainText("Jo Sample");

  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto(app.origin + RESUME);
  await expect(visitor).toHaveURL(`${app.origin}${BASE_PATH}/sign-in`);

  const answer = async (who: Page, address: string) => {
    const response = await who.request.get(address);
    // The time of the answer is the only difference allowed.
    const headers = { ...response.headers(), date: "" };
    return { status: response.status(), headers, body: await response.text() };
  };
  const madeUp = `${app.origin}${RESUME}/00000000-0000-4000-8000-000000000000/pdf`;
  const missing = await answer(other, madeUp);
  expect(missing).toMatchObject({ status: 404, body: "Not found" });
  expect(await answer(other, url)).toEqual(missing);
  expect(await answer(visitor, url)).toEqual(missing);
  expect(await answer(visitor, madeUp)).toEqual(missing);
});

test("a second upload is refused and explained, and the first is kept", async ({
  page,
  app,
}) => {
  await signIn(page, app, "jo@example.com");
  const stale = await page.context().newPage();
  await stale.goto(app.origin + RESUME);
  await upload(page, fixture("clean-resume"));
  await expectResume(page, "Jo Sample");

  await upload(stale, fixture("ten-pages"));
  await expect(stale.getByText("You already have a Resume here")).toBeVisible();
  await stale.getByRole("link", { name: "See your Resume" }).click();
  await expectResume(stale, "Jo Sample");
});

test("of several uploads at once, one is kept", async ({ page, app }) => {
  await signIn(page, app, "jo@example.com");

  const answers = await Promise.all(
    Array.from({ length: 4 }, () => post(page, app.origin)),
  );

  expect(answers.map(({ text }) => text.trim())).toContain("{}");
  expect(answers.filter(({ text }) => text.trim() === "{}")).toHaveLength(1);
  expect(await savedDirectories(app)).toHaveLength(1);
});

test("an upload is finished even if the User leaves", async ({ page, app }) => {
  await signIn(page, app, "jo@example.com");
  await page.getByLabel("Your resume as a PDF").setInputFiles(fixture("clean-resume"));
  await Promise.all([
    page.waitForResponse((response) => response.url().endsWith("/upload")),
    page.getByRole("button", { name: "Upload and analyse" }).click(),
  ]);
  await page.goto("about:blank");

  await expect(async () => {
    await page.goto(app.origin + RESUME);
    await expect(
      page.getByRole("heading", { name: "Your Resume", exact: true }),
    ).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 15_000 });
  await expectResume(page, "Jo Sample");
});

test("an upload needs a signed-in User and this site", async ({
  page,
  app,
}) => {
  expect(await post(page, app.origin)).toEqual({
    status: 401,
    text: '{"problem":"signed-out"}',
  });

  await signIn(page, app, "jo@example.com");
  const forged: Record<string, string>[] = [
    {},
    { origin: "https://attacker.example.com" },
  ];
  for (const headers of forged) {
    expect((await post(page, app.origin, undefined, headers)).status).toBe(500);
  }
  expect(await savedDirectories(app)).toEqual([]);
});

test.describe("with a limit of two uploads in 30 minutes", () => {
  test.use({
    settings: { UPLOADS_PER_USER: "2", UPLOADS_WINDOW_MINUTES: "30" },
  });

  test("each User has their own limit, and it frees up", async ({
    page,
    app,
    browser,
  }) => {
    await signIn(page, app, "jo@example.com");
    for (let count = 0; count < 2; count++) {
      await upload(page, fixture("damaged"));
      await expect(page.getByText("This PDF is damaged")).toBeVisible();
    }
    await upload(page, fixture("clean-resume"));
    await expect(page.getByText("You’ve uploaded too many files")).toBeVisible();

    const other = await newUser(browser, app, "sam@example.com");
    await upload(other, fixture("clean-resume"));
    await expectResume(other, "Jo Sample");

    await app.advanceClock(31 * 60_000);
    await upload(page, fixture("clean-resume"));
    await expectResume(page, "Jo Sample");
  });
});

test("a page of detailed artwork can be analysed", async ({ page, app }) => {
  test.setTimeout(60_000);
  await signIn(page, app, "jo@example.com");
  // More than an analysis has memory for, if it keeps all of each shape.
  const shapes = Array.from(
    { length: 600_000 },
    (_, i) => `${i % 600} ${i % 300} m ${(i * 7) % 600} ${i % 290} l S`,
  );
  await upload(page, {
    name: "artwork.pdf",
    mimeType: "application/pdf",
    buffer: rawPdf({ content: `${plainResume}\n${shapes.join("\n")}`, isCompressed: true }),
  });

  // An analysis may take 30 seconds, and this one needs several.
  await expect(
    page.getByRole("heading", { name: "Your Resume", exact: true }),
  ).toBeVisible({ timeout: 35_000 });
  await expectResume(page, "Jo Sample");
});

test("a PDF that crashes or stalls the parser harms nothing else", async ({
  page,
  app,
  browser,
}) => {
  // The time limit is really 30 seconds, and there is no way to shorten it.
  test.setTimeout(90_000);
  await signIn(page, app, "jo@example.com");
  const second = await newUser(browser, app, "sam@example.com");
  const third = await newUser(browser, app, "kim@example.com");

  await upload(page, {
    name: "secret-name.pdf",
    mimeType: "application/pdf",
    buffer: readFileSync(fixture("crashes-parser")),
  });
  await expect(
    page.getByText("Something in this PDF stopped us from reading it"),
  ).toBeVisible({ timeout: 25_000 });

  const started = Date.now();
  await upload(page, fixture("stalls-parser"));
  await upload(second, fixture("stalls-parser"));
  for (const waiting of [page, second]) {
    await expect(waiting.getByRole("status")).toContainText(
      "Step 2 of 2: analysing your Resume",
    );
  }

  // As many are running as may, so the next one is told to wait.
  await upload(third, fixture("clean-resume"));
  await expect(
    third.getByText("We’re analysing other people’s resumes"),
  ).toBeVisible();
  expect(await post(page, app.origin)).toEqual({
    status: 409,
    text: '{"problem":"already-uploading"}',
  });
  await third.goto(`${app.origin}${BASE_PATH}/sample`);
  await expect(
    third.getByRole("heading", { name: "Sample Analysis" }),
  ).toBeVisible();

  for (const waiting of [page, second]) {
    await expect(
      waiting.getByText("Reading this PDF took more than 30 seconds"),
    ).toBeVisible({ timeout: 40_000 });
  }
  expect(Date.now() - started).toBeGreaterThan(29_000);
  expect(await savedDirectories(app)).toEqual([]);

  // Both places are free again, so what held them has gone.
  await Promise.all(
    [page, second].map(async (free) => {
      await upload(free, fixture("clean-resume"));
      await expectResume(free, "Jo Sample");
    }),
  );
  expect(app.logs()).toContain("An analysis was stopped after 30 seconds.");
  expect(app.logs()).toContain("An analysis gave no usable result.");
  for (const secret of ["secret-name", "stalls-parser", "Jo Sample", "jo@"]) {
    expect(app.logs()).not.toContain(secret);
  }
});

test("the upload and results pages fit a small phone", async ({
  page,
  app,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const contentWidth = () =>
    page.evaluate(() => document.documentElement.scrollWidth);
  await signIn(page, app, "jo.with.a.long.address@example.com");
  await expectUploadPage(page);
  expect(await contentWidth()).toBeLessThanOrEqual(320);

  await upload(page, fixture("clean-resume"));
  await expectResume(page, "Jo Sample");
  expect(await contentWidth()).toBeLessThanOrEqual(320);
});

test.describe("error page", () => {
  /** Collects anything the content security policy blocks. */
  function blockedOn(page: Page) {
    const blocked: string[] = [];
    page.on("console", (message) => {
      if (/Content Security Policy/.test(message.text())) {
        blocked.push(message.text());
      }
    });
    return blocked;
  }

  const expectErrorPage = async (page: Page) => {
    await expect(
      page.getByRole("heading", { level: 1, name: "Something went wrong" }),
    ).toBeVisible();
    // The app's own style, which the policy would block if it were inline.
    await expect(page.getByRole("button", { name: "Try again" })).toHaveCSS(
      "background-color",
      "rgb(11, 92, 74)",
    );
  };

  test("replaces a page that fails, and the log doesn't quote the Resume", async ({
    page,
    app,
  }) => {
    await signIn(page, app, "jo@example.com");
    await upload(page, fixture("clean-resume"));
    await expectResume(page, "Jo Sample");
    const [id = ""] = await savedDirectories(app);
    const file = path.join(app.dataDir, "resumes", id, "analysis.json");
    expect(existsSync(file)).toBe(true);
    const analysis = readFileSync(file);
    await writeFile(file, "Jo Sample");
    const blocked = blockedOn(page);

    expect((await page.goto(app.origin + RESUME))?.status()).toBe(500);
    await expectErrorPage(page);
    await expect(page).toHaveTitle("Something went wrong | Resume Analyzer");
    await expect(page.getByRole("banner")).toContainText("jo@example.com");
    expect(app.logs()).toContain("A stored Analysis is damaged.");
    expect(app.logs()).not.toContain("Jo Sample");
    expect(blocked).toEqual([]);

    await writeFile(file, analysis);
    await page.getByRole("button", { name: "Try again" }).click();
    await expectResume(page, "Jo Sample");
  });

  test("still appears when every page fails", async ({ page, app }) => {
    await signIn(page, app, "jo@example.com");
    const db = new DatabaseSync(path.join(app.dataDir, "resume-analyzer.db"));
    db.exec("ALTER TABLE session RENAME TO missing");
    const blocked = blockedOn(page);

    expect((await page.goto(app.origin + BASE_PATH))?.status()).toBe(500);
    await expectErrorPage(page);
    expect(blocked).toEqual([]);

    db.exec("ALTER TABLE missing RENAME TO session");
    db.close();
    await page.getByRole("link", { name: "Go to the home page" }).click();
    await expect(
      page.getByRole("heading", { name: "See what a machine" }),
    ).toBeVisible();
  });
});
