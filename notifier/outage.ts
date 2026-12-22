import { readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Settings } from "./settings.ts";

const MINUTE = 60_000;
const CHECK_AFTER = 2 * MINUTE;
const RETRY_AFTER = 10 * MINUTE;
const EMAIL_INTERVAL = 24 * 60 * MINUTE;
const REQUEST_LIMIT = 10_000;

/** Kept in a file, so that a restart changes nothing. Times are in ms. */
type State = {
  lastEmailAt?: number;
  /**
   * A failed visit that is still to be checked, or emailed about. Once it is
   * confirmed, Resend may have the email, so that same email is repeated until
   * Resend says so.
   */
  pending?: { firstFailedAt: number; confirmed: boolean };
};

/**
 * Decides when the maintainer hears about an Outage. Returns a function to call
 * on each failed visit. Throws if it can't keep its record in the data
 * directory.
 */
export function watchForOutages(settings: Settings): () => void {
  const file = path.join(settings.dataDir, "state.json");
  let state = load(file);
  try {
    save();
  } catch (error) {
    throw new Error("The notifier can't write to DATA_DIR.", { cause: error });
  }

  function save() {
    // Renaming means a crash can't leave half a file behind.
    writeFileSync(`${file}.part`, JSON.stringify(state), { flush: true });
    renameSync(`${file}.part`, file);
  }

  async function handlePending() {
    const { pending } = state;
    if (!pending) return;
    try {
      if (!pending.confirmed) {
        const reason = await whyNoEmail();
        if (reason) {
          console.log(`${reason}, so no email was sent.`);
          state = { lastEmailAt: state.lastEmailAt };
          save();
          return;
        }
        pending.confirmed = true;
      }
      // Recorded before sending, so that after a crash the same email is sent
      // again, which Resend ignores, and not a second one.
      save();
      const refusal = await sendEmail(settings, pending.firstFailedAt);
      if (refusal) {
        // Nothing was sent, so by the next try the app may have recovered.
        pending.confirmed = false;
        save();
        throw new Error(refusal);
      }
      state = { lastEmailAt: Date.now() };
      console.log("The app isn't responding. The maintainer was emailed.");
      save();
    } catch (error) {
      console.error(
        state.pending
          ? `The email about an Outage couldn't be sent, and will be tried again in 10 minutes. ${describe(error)}`
          : `The notifier's record couldn't be saved. ${describe(error)}`,
      );
      if (state.pending) schedule(RETRY_AFTER);
    }
  }

  async function whyNoEmail(): Promise<string | undefined> {
    if (await isAnswering(settings.appAddress)) {
      return "The app is answering again";
    }
    if (state.lastEmailAt === undefined) return;
    // If the clock has been put back, count from now. This isn't done on
    // starting, when a machine's clock may not have been set yet.
    state.lastEmailAt = Math.min(state.lastEmailAt, Date.now());
    if (Date.now() - state.lastEmailAt < EMAIL_INTERVAL) {
      return "The app isn't responding, but an email was sent in the last 24 hours";
    }
  }

  const schedule = (delay: number) => void setTimeout(handlePending, delay);

  if (state.pending) {
    const { confirmed, firstFailedAt } = state.pending;
    const remaining = firstFailedAt + CHECK_AFTER - Date.now();
    schedule(confirmed ? 0 : Math.min(Math.max(0, remaining), CHECK_AFTER));
  }

  return () => {
    if (state.pending) return;
    state.pending = { firstFailedAt: Date.now(), confirmed: false };
    schedule(CHECK_AFTER);
    try {
      save();
    } catch (error) {
      console.error(`A failed visit couldn't be recorded. ${describe(error)}`);
    }
  };
}

function load(file: string): State {
  const time = (value: unknown) => {
    if (typeof value !== "number") throw new Error("Not a time");
    return value;
  };
  try {
    const { lastEmailAt, pending } = JSON.parse(readFileSync(file, "utf8"));
    return {
      lastEmailAt: lastEmailAt === undefined ? undefined : time(lastEmailAt),
      pending: pending && {
        firstFailedAt: time(pending.firstFailedAt),
        confirmed: pending.confirmed === true,
      },
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    console.error(
      "The notifier's record couldn't be read, so no email will be sent for 24 hours, in case one just was.",
    );
    return { lastEmailAt: Date.now() };
  }
}

/**
 * Any answer in time will do, even an error: an error inside a running app is
 * not an Outage.
 */
async function isAnswering(appAddress: string): Promise<boolean> {
  try {
    await request(`${appAddress}/resumeanalyzer/health`, {
      redirect: "manual",
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Returns why Resend refused the email, if it did. Throws if it isn't clear
 * whether Resend has it. Neither ever includes the address.
 */
async function sendEmail(
  settings: Settings,
  firstFailedAt: number,
): Promise<string | undefined> {
  const time = new Date(firstFailedAt).toISOString();
  const { ok, status, body } = await request("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${settings.resendApiKey}`,
      "Content-Type": "application/json",
      // Resend ignores a repeated key for 24 hours, which is long enough.
      "Idempotency-Key": `resume-analyzer-outage-${time}`,
    },
    body: JSON.stringify({
      from: settings.emailFrom,
      to: settings.alertTo,
      subject: "Resume Analyzer isn't responding",
      text: [
        "Visitors to Resume Analyzer were told that it isn't responding.",
        `First failed visit: ${time.slice(0, 19).replace("T", " ")} UTC`,
        "The app was checked at least 2 minutes after that and still didn't answer.",
        "You won't get another of these emails for 24 hours, even if the app recovers and fails again.",
      ].join("\n\n"),
    }),
  });
  if (ok) return;
  // Resend's message can repeat the address, but its error name can't.
  const name = /"name":\s*"(\w+)"/.exec(body)?.[1] ?? "";
  const answer = `Resend answered with status ${status} ${name}`.trim();
  // 409 means that Resend already has an email with this key.
  if (status >= 500 || status === 409) throw new Error(answer);
  return answer;
}

/**
 * Fetches a whole response, or throws if that takes too long. It uses setTimeout
 * and not AbortSignal.timeout so that tests can move its clock.
 */
async function request(url: string, init: RequestInit) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_LIMIT);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    const body = await response.text();
    return { ok: response.ok, status: response.status, body };
  } finally {
    clearTimeout(timer);
  }
}

const describe = (error: unknown) =>
  error instanceof Error ? `${error.name}: ${error.message}` : "Unknown error";
