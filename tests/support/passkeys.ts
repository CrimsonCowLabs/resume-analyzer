import { expect, type Page } from "@playwright/test";
import type { RunningApp } from "./start-app";
import { BASE_PATH } from "./test";

/** A pretend device that keeps passkeys for one page, as a phone would. */
export class Device {
  private constructor(
    private readonly cdp: Awaited<ReturnType<typeof connect>>,
    private readonly authenticatorId: string,
  ) {}

  static async addTo(page: Page): Promise<Device> {
    const cdp = await connect(page);
    const { authenticatorId } = await cdp.send(
      "WebAuthn.addVirtualAuthenticator",
      {
        options: {
          protocol: "ctap2",
          transport: "internal",
          hasResidentKey: true,
          hasUserVerification: true,
          isUserVerified: true,
          automaticPresenceSimulation: true,
        },
      },
    );
    return new Device(cdp, authenticatorId);
  }

  /** The passkeys it holds. */
  async passkeys() {
    const { authenticatorId } = this;
    const { credentials } = await this.cdp.send("WebAuthn.getCredentials", {
      authenticatorId,
    });
    return credentials;
  }

  /** Whether the person passes its fingerprint, face or PIN check. */
  async recognisePerson(isUserVerified: boolean) {
    const { authenticatorId } = this;
    await this.cdp.send("WebAuthn.setUserVerified", {
      authenticatorId,
      isUserVerified,
    });
  }
}

async function connect(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  return cdp;
}

/** Fills in the form on the settings page that adds a passkey. */
export async function submitPasskey(
  page: Page,
  app: Pick<RunningApp, "origin">,
  name: string,
) {
  await page.goto(`${app.origin}${BASE_PATH}/settings`);
  await page.getByLabel("Name for a new passkey").fill(name);
  await page.getByRole("button", { name: "Add a passkey" }).click();
}

export async function addPasskey(
  page: Page,
  app: Pick<RunningApp, "origin">,
  name: string,
) {
  await submitPasskey(page, app, name);
  await expect(passkeyRow(page, name)).toBeVisible();
}

/** The entry in settings for the passkey with this name. */
export const passkeyRow = (page: Page, name: string) =>
  page
    .getByRole("list", { name: "Your passkeys" })
    .getByRole("listitem")
    .filter({ has: page.getByText(name, { exact: true }) });

/** Presses the button on the sign-in page that uses a passkey. */
export async function usePasskey(page: Page, app: Pick<RunningApp, "origin">) {
  await page.goto(`${app.origin}${BASE_PATH}/sign-in`);
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
}

export async function removePasskey(page: Page, name: string) {
  await page.getByRole("button", { name: `Remove ${name}` }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Remove passkey" })
    .click();
  await expect(passkeyRow(page, name)).toHaveCount(0);
}
