import { expect, type Page } from "@playwright/test";
import type { RunningApp } from "./start-app";
import { BASE_PATH } from "./test";

/** What signing in needs to know about an app. */
type AppWithInbox = Pick<RunningApp, "origin" | "emailsTo">;

/** Asks for a magic link on the sign-in page. */
export async function requestLink(page: Page, app: AppWithInbox, email: string) {
  await page.goto(`${app.origin}${BASE_PATH}/sign-in`);
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Email me a link" }).click();
}

/** Waits for the `count`th email to an address and returns the link in it. */
export async function linkSentTo(app: AppWithInbox, email: string, count = 1) {
  await expect
    .poll(async () => (await app.emailsTo(email)).length)
    .toBe(count);
  const { text } = (await app.emailsTo(email))[count - 1]!;
  const link = /https?:\/\/\S+/.exec(text)?.[0];
  if (!link) throw new Error("The email has no link in it.");
  return link;
}

export async function openLink(page: Page, link: string) {
  // Two links differ only after the #, so a browser already at one of them
  // wouldn't load the other.
  await page.goto("about:blank");
  await page.goto(link);
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** Signs in by magic link, signing up first if the address is new. */
export async function signIn(page: Page, app: AppWithInbox, email: string) {
  const earlier = (await app.emailsTo(email)).length;
  await requestLink(page, app, email);
  await openLink(page, await linkSentTo(app, email, earlier + 1));
  await expectSignedIn(page, email);
}

export async function expectSignedIn(page: Page, email: string) {
  await expect(page.getByRole("banner")).toContainText(email);
}

export async function expectSignedOut(page: Page) {
  await expect(
    page.getByRole("banner").getByRole("link", { name: "Sign in" }),
  ).toBeVisible();
}
