import { chmod, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect } from "@playwright/test";
import {
  startNotifier,
  test,
  type Notifier,
} from "./support/start-notifier";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

const visit = (notifier: Notifier, init?: RequestInit) =>
  fetch(`${notifier.origin}/resumeanalyzer`, init);

/** Waits until the log has said something the given number of times. */
const logged = (notifier: Notifier, message: string, times = 1) =>
  expect
    .poll(() => notifier.logs().split(message).length - 1)
    .toBe(times);

const SENT = "The maintainer was emailed";
const RECOVERED = "The app is answering again";
const LIMITED = "in the last 24 hours";
const NOT_SENT = "couldn't be sent";

test.describe("the down page", () => {
  for (const method of ["GET", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"]) {
    for (const target of ["/", "/resumeanalyzer/health", "/a/b?c=%zz"]) {
      test(`answers ${method} ${target}`, async ({ notifier }) => {
        const response = await fetch(notifier.origin + target, {
          method,
          body: method === "GET" ? undefined : "x".repeat(200_000),
        });

        expect(response.status).toBe(503);
        expect(response.headers.get("cache-control")).toBe("no-store");
        expect(response.headers.get("content-type")).toBe(
          "text/html; charset=utf-8",
        );
        const html = await response.text();
        expect(html).toContain("isn’t responding");
        expect(html).toContain("try again later");
      });
    }
  }

  test("answers HEAD without a body, and very large headers", async ({
    notifier,
  }) => {
    const response = await visit(notifier, {
      method: "HEAD",
      headers: { "X-Large": "x".repeat(100_000) },
    });

    expect(response.status).toBe(503);
    expect(await response.text()).toBe("");
  });

  test("needs nothing else, and blocks everything else", async ({
    page,
    notifier,
  }) => {
    const requests: string[] = [];
    const messages: string[] = [];
    page.on("request", (request) => requests.push(request.url()));
    page.on("console", (message) => messages.push(message.text()));
    const response = await page.goto(`${notifier.origin}/resumeanalyzer`);

    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    // Its own style is allowed, so the page isn't left plain.
    await expect(page.locator("body")).toHaveCSS(
      "background-color",
      "rgb(233, 238, 236)",
    );
    expect(requests).toEqual([`${notifier.origin}/resumeanalyzer`]);
    expect(messages.filter((text) => /policy/i.test(text))).toEqual([]);
    const policy = response!.headers()["content-security-policy"];
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).not.toContain("unsafe");
    expect(policy).not.toContain("script-src");
  });
});

test("many failed visits lead to one check after 2 minutes, and one email", async ({
  app,
  notifier,
}) => {
  await visit(notifier);
  await notifier.advance(30 * SECOND);
  await Promise.all(Array.from({ length: 50 }, () => visit(notifier)));
  await notifier.advance(90 * SECOND - 1);
  expect(app.requests).toEqual([]);

  await notifier.advance(1);
  await logged(notifier, SENT);
  expect(app.requests).toEqual(["/resumeanalyzer/health"]);
  expect(notifier.attempts).toHaveLength(1);
  expect(notifier.attempts[0]).toMatchObject({
    url: "https://api.resend.com/emails",
    method: "POST",
    authorization: "Bearer made-up-key",
    body: {
      from: "Resume Analyzer <alerts@example.com>",
      to: "maintainer@example.com",
      subject: "Resume Analyzer isn't responding",
    },
  });
  expect(notifier.inbox()[0]!.text).toContain("2030-01-02 03:04:05 UTC");
});

test("neither the email nor the log says anything about the visitor", async ({
  notifier,
}) => {
  await fetch(`${notifier.origin}/resumeanalyzer/private-path?private-query`, {
    headers: {
      "CF-Connecting-IP": "203.0.113.77",
      "X-Forwarded-For": "203.0.113.77",
      "User-Agent": "private-browser",
      Cookie: "session=private-cookie",
      Referer: "https://private-referrer.example.com",
    },
  });
  await notifier.advance(2 * MINUTE);
  await logged(notifier, SENT);

  const said = JSON.stringify(notifier.attempts) + notifier.logs();
  expect(said).not.toMatch(/private|203\.0\.113|127\.0\.0\.1/);
  expect(notifier.logs()).not.toMatch(/example\.com|made-up-key/);
});

for (const mode of ["up", "failing"] as const) {
  test(`no email is sent if the app is ${mode} at the check`, async ({
    app,
    notifier,
  }) => {
    await visit(notifier);
    app.mode = mode;
    await notifier.advance(2 * MINUTE);
    await logged(notifier, RECOVERED);
    expect(notifier.attempts).toEqual([]);

    // That didn't use up the day's email.
    app.mode = "down";
    await visit(notifier);
    await notifier.advance(2 * MINUTE);
    await logged(notifier, SENT);
  });
}

test("a health check that hangs counts as down", async ({ app, notifier }) => {
  app.mode = "hanging";
  await visit(notifier);
  await notifier.advance(2 * MINUTE);
  await expect.poll(() => app.requests.length).toBe(1);
  expect(notifier.attempts).toEqual([]);

  await notifier.advance(10 * SECOND);
  await logged(notifier, SENT);
});

test("at most one email is sent in 24 hours, even across recoveries and restarts", async ({
  app,
  notifier,
}) => {
  await visit(notifier);
  await notifier.advance(2 * MINUTE);
  await logged(notifier, SENT);

  app.mode = "up";
  await visit(notifier);
  await notifier.advance(2 * MINUTE);
  await logged(notifier, RECOVERED);

  app.mode = "down";
  await notifier.restart(HOUR);
  await visit(notifier);
  await notifier.advance(2 * MINUTE);
  await logged(notifier, LIMITED);

  // This check comes one millisecond before 24 hours are up.
  await notifier.advance(22 * HOUR + 54 * MINUTE - 1);
  await visit(notifier);
  await notifier.advance(2 * MINUTE);
  await logged(notifier, LIMITED, 2);
  expect(notifier.inbox()).toHaveLength(1);

  await visit(notifier);
  await notifier.advance(2 * MINUTE);
  await logged(notifier, SENT, 2);
  expect(notifier.inbox()).toHaveLength(2);
  expect(notifier.inbox()[1]!.text).toContain("2030-01-03 03:06:04 UTC");
});

test("a restart during the 2 minutes doesn't lose the check or the time", async ({
  notifier,
}) => {
  await visit(notifier);
  await notifier.advance(MINUTE);
  await notifier.restart();
  await visit(notifier);
  await notifier.advance(MINUTE);
  await logged(notifier, SENT);

  expect(notifier.inbox()[0]!.text).toContain("2030-01-02 03:04:05 UTC");
});

test("an email that can't be sent is tried again every 10 minutes, and doesn't use up the 24 hours", async ({
  notifier,
}) => {
  await notifier.answerFromResend("refuse");
  await visit(notifier);
  await notifier.advance(2 * MINUTE);
  await logged(notifier, NOT_SENT);
  expect(notifier.logs()).toContain("status 422 made_up_error");
  expect(notifier.logs()).not.toContain("maintainer@example.com");

  await visit(notifier);
  await notifier.advance(10 * MINUTE - 1);
  expect(notifier.attempts).toHaveLength(1);
  await notifier.advance(1);
  await logged(notifier, NOT_SENT, 2);

  await notifier.answerFromResend("accept");
  await notifier.advance(10 * MINUTE);
  await logged(notifier, SENT);
  expect(notifier.attempts).toHaveLength(3);
  expect(notifier.inbox()[0]!.text).toContain("2030-01-02 03:04:05 UTC");
});

test("a refused email isn't sent once the app has recovered", async ({
  app,
  notifier,
}) => {
  await notifier.answerFromResend("refuse");
  await visit(notifier);
  await notifier.advance(2 * MINUTE);
  await logged(notifier, NOT_SENT);

  app.mode = "up";
  await notifier.answerFromResend("accept");
  await notifier.advance(10 * MINUTE);
  await logged(notifier, RECOVERED);
  expect(notifier.inbox()).toEqual([]);
});

test("a clock that is behind for a while after a restart doesn't allow a second email", async ({
  notifier,
}) => {
  await visit(notifier);
  await notifier.advance(2 * MINUTE);
  await logged(notifier, SENT);

  await notifier.restart(-48 * HOUR);
  await notifier.restart(49 * HOUR);
  await visit(notifier);
  await notifier.advance(2 * MINUTE);
  await logged(notifier, LIMITED);
});

test("an email sent while the clock was far ahead holds back others for only 24 hours", async ({
  notifier,
}) => {
  await visit(notifier);
  await notifier.advance(2 * MINUTE);
  await logged(notifier, SENT);

  await notifier.restart(-365 * 24 * HOUR);
  await visit(notifier);
  await notifier.advance(2 * MINUTE);
  await logged(notifier, LIMITED);
  await notifier.advance(24 * HOUR);
  await visit(notifier);
  await notifier.advance(2 * MINUTE);
  await logged(notifier, SENT, 2);
});

test("an email that Resend took without saying so isn't delivered twice", async ({
  app,
  notifier,
}) => {
  await notifier.answerFromResend("accept, then hang");
  await visit(notifier);
  await notifier.advance(2 * MINUTE);
  await expect.poll(() => notifier.attempts.length).toBe(1);
  await notifier.advance(10 * SECOND);
  await logged(notifier, NOT_SENT);

  // Neither a recovery nor a restart in between makes it a different email.
  app.mode = "up";
  await notifier.answerFromResend("accept");
  await notifier.restart();
  await notifier.advance(10 * MINUTE);
  await logged(notifier, SENT);
  expect(notifier.attempts).toHaveLength(2);
  expect(notifier.inbox()).toHaveLength(1);
});

test("no email is sent while it can't be recorded, but the page still works", async ({
  dataDir,
  notifier,
}) => {
  await chmod(dataDir, 0o500);
  try {
    expect((await visit(notifier)).status).toBe(503);
    await notifier.advance(2 * MINUTE);
    await logged(notifier, NOT_SENT);
    expect(notifier.attempts).toEqual([]);
    expect((await visit(notifier)).status).toBe(503);
  } finally {
    await chmod(dataDir, 0o700);
  }

  await notifier.advance(10 * MINUTE);
  await logged(notifier, SENT);
});

for (const damaged of ["", "{", "null", '{"lastEmailAt":"yesterday"}']) {
  test(`a state file holding ${damaged || "nothing"} counts as an email just sent`, async ({
    dataDir,
    notifier,
  }) => {
    await visit(notifier);
    await notifier.advance(2 * MINUTE);
    await logged(notifier, SENT);
    const [file, ...others] = await readdir(dataDir);
    expect(others).toEqual([]);
    await writeFile(path.join(dataDir, file!), damaged);
    await notifier.restart();
    expect(notifier.logs()).toContain("couldn't be read");

    await visit(notifier);
    await notifier.advance(2 * MINUTE);
    await logged(notifier, LIMITED);
    await notifier.advance(24 * HOUR);
    await visit(notifier);
    await notifier.advance(2 * MINUTE);
    await logged(notifier, SENT, 2);
  });
}

test.describe("settings", () => {
  const refusal = async (env: Record<string, string>) => {
    try {
      await (await startNotifier(env)).stop();
    } catch (error) {
      return String(error);
    }
    throw new Error("The notifier started.");
  };

  test("the notifier names every setting it still needs", async ({
    dataDir,
  }) => {
    const message = await refusal({
      DATA_DIR: dataDir,
      APP_ADDRESS: "",
      RESEND_API_KEY: "",
      EMAIL_FROM: "",
      ALERT_TO: " ",
    });

    for (const name of [
      "APP_ADDRESS",
      "RESEND_API_KEY",
      "EMAIL_FROM",
      "ALERT_TO",
    ]) {
      expect(message).toContain(`${name} is not set`);
    }
    expect(message).toContain("exited with code 1");
  });

  for (const [name, value] of [
    ["APP_ADDRESS", "app.example.net:3000"],
    ["APP_ADDRESS", "http://app.example.net/resumeanalyzer"],
    ["APP_ADDRESS", "ftp://192.0.2.10"],
    ["ALERT_TO", "maintainer"],
    ["EMAIL_FROM", "Resume Analyzer"],
  ] as const) {
    test(`the notifier won't start with ${name} set to ${value}`, async ({
      app,
      dataDir,
    }) => {
      const message = await refusal({
        DATA_DIR: dataDir,
        APP_ADDRESS: app.origin,
        [name]: value,
      });

      expect(message).toContain(`- ${name} `);
      expect(message).not.toContain(value);
    });
  }

  test("the notifier won't start if it can't keep its record", async ({
    app,
    dataDir,
  }) => {
    await chmod(dataDir, 0o500);
    const message = await refusal({ DATA_DIR: dataDir, APP_ADDRESS: app.origin });

    expect(message).toContain("DATA_DIR");
    expect(message).toContain("exited with code 1");
  });
});
