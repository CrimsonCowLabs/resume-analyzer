import { randomUUID } from "node:crypto";
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { settings } from "./settings";

export type Email = { to: string; subject: string; text: string };

/**
 * Sends an email, or throws if it couldn't be handed over. Errors never include
 * the address or the text, so they are safe to log.
 */
export async function sendEmail(email: Email): Promise<void> {
  const config = settings().email;
  if (config.via === "files") return writeToInbox(config.directory, email);

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ from: config.from, ...email }),
    signal: AbortSignal.timeout(10_000),
  }).catch((error: unknown) => {
    const reason = error instanceof Error ? error.name : "unknown error";
    throw new Error(`Resend could not be reached (${reason}).`);
  });
  if (!response.ok) {
    // Resend's message can repeat the address, but its error name can't.
    const body: unknown = await response.json().catch(() => null);
    const name =
      body && typeof body === "object" && "name" in body ? body.name : "";
    throw new Error(
      `Resend refused an email with status ${response.status} ${name}`.trim(),
    );
  }
}

async function writeToInbox(directory: string, email: Email) {
  await mkdir(directory, { recursive: true });
  const file = path.join(directory, `${Date.now()}-${randomUUID()}.json`);
  // Renaming makes the whole file appear at once to a test that is waiting.
  await writeFile(`${file}.part`, JSON.stringify(email, null, 2));
  await rename(`${file}.part`, file);
  console.log(`Email written to ${file}`);
}
