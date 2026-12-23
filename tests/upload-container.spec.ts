import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { signIn } from "./support/sign-in";
import type { Email } from "./support/start-app";
import { expect, test } from "./support/test";
import { expectResume, fixture, upload } from "./support/upload";

/** Reads the fake inbox inside the container that scripts/test-image.sh starts. */
async function emailsTo(address: string): Promise<Email[]> {
  const script = `
    const fs = require("node:fs");
    const inbox = process.env.TEST_SUPPORT_DIR + "/inbox/";
    const files = fs.existsSync(inbox) ? fs.readdirSync(inbox).sort() : [];
    const emails = files.filter((file) => file.endsWith(".json"));
    console.log("[" + emails.map((file) => fs.readFileSync(inbox + file)) + "]");
  `;
  const { stdout } = await promisify(execFile)("docker", [
    "exec",
    process.env.UPLOAD_CONTAINER!,
    "node",
    "-e",
    script,
  ]);
  const emails: Email[] = JSON.parse(stdout);
  return emails.filter(({ to }) => to === address);
}

test(
  "the image analyses an upload, and survives one that crashes the parser",
  { tag: "@upload-container" },
  async ({ page, appOrigin }) => {
    await signIn(page, { origin: appOrigin, emailsTo }, "jo@example.com");

    // The second would lose a page's text and get a false Finding if running out
    // of memory went unnoticed. How much it takes depends on Node.js's version,
    // so this is tested only here.
    for (const pdf of ["crashes-parser", "loses-second-page"]) {
      await upload(page, fixture(pdf));
      await expect(
        page.getByText("Something in this PDF stopped us from reading it"),
      ).toBeVisible({ timeout: 25_000 });
      await page.reload();
    }

    await upload(page, fixture("clean-resume"));
    await expectResume(page, "Jo Sample");
  },
);
