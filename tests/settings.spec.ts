import { expect, startApp, test } from "./support/test";

const production = {
  PUBLIC_ORIGIN: "https://example.com",
  TEST_SUPPORT_DIR: "",
  RESEND_API_KEY: "made-up-key",
  EMAIL_FROM: "links@example.com",
};

/** Starts an app that should refuse to, and returns what it said. */
async function refusal(env: Record<string, string>): Promise<string> {
  try {
    const app = await startApp(env);
    await app.stop();
  } catch (error) {
    return String(error);
  }
  throw new Error("The app started.");
}

test("the app starts with production settings", async () => {
  await (await startApp(production)).stop();
});

test("the app won't start without the settings it needs, and names them all", async () => {
  const message = await refusal({
    PUBLIC_ORIGIN: "",
    AUTH_SECRET: "",
    TEST_SUPPORT_DIR: "",
  });

  for (const name of [
    "PUBLIC_ORIGIN",
    "AUTH_SECRET",
    "RESEND_API_KEY",
    "EMAIL_FROM",
  ]) {
    expect(message).toContain(`${name} is not set`);
  }
  expect(message).toContain("exited with code 1");
});

test("passkeys can belong to a parent of the site's domain", async () => {
  const app = await startApp({
    ...production,
    PUBLIC_ORIGIN: "https://app.example.com",
    PASSKEY_DOMAIN: "example.com",
  });
  await app.stop();
});

for (const [name, value] of [
  ["TEST_SUPPORT_DIR", "/tmp/resume-analyzer-never-made"],
  ["AUTH_SECRET", "too-short"],
  ["PUBLIC_ORIGIN", "http://example.com"],
  ["PUBLIC_ORIGIN", "https://example.com/resumeanalyzer"],
  ["PUBLIC_ORIGIN", "example.com"],
  ["SIGNUPS_OPEN", "yes"],
  ["LINKS_PER_EMAIL", "0"],
  ["PASSKEY_DOMAIN", "example.org"],
  ["PASSKEY_DOMAIN", "app.example.com"],
  ["PASSKEY_DOMAIN", "ample.com"],
  ["PASSKEY_DOMAIN", "com"],
  ["PASSKEY_DOMAIN", "https://example.com"],
  ["PASSKEY_TRIES_PER_CLIENT", "0"],
  ["UPLOADS_PER_USER", "0"],
  ["TRUSTED_PROXIES", "proxy.example.com"],
  ["TRUSTED_PROXIES", "192.0.2.0/33"],
] as const) {
  test(`the app won't start in production with ${name} set to ${value}`, async () => {
    const message = await refusal({ ...production, [name]: value });

    expect(message).toContain(`- ${name} `);
    expect(message).toContain("exited with code 1");
  });
}
