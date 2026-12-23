import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { BASE_PATH } from "../app/base-path";
import { database } from "../server/database";
import { EmailRefused, sendEmail } from "../server/email";
import { settings } from "../server/settings";

const MINUTE = 60 * 1000;
export const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const WARN_AFTER = 83 * DAY;
const DELETE_AFTER = 90 * DAY;
const NOTICE = 7 * DAY;

/** Resend ignores a repeated key for 24 hours. This leaves time to send. */
const REUSE_KEY_FOR = 23 * HOUR;
/** Short, so that a repeat of an email that may have arrived fits in that time. */
const WAIT_AFTER_NO_ANSWER = HOUR;
const LONGEST_WAIT_AFTER_REFUSAL = DAY;
/** Leaves most of Resend's limit, a few emails a second, to sign-in links. */
const PAUSE_BETWEEN_EMAILS = 1000;

/** An email that is about to be sent. The same `key` always means the same email. */
type Warning = {
  userId: string;
  email: string;
  lastSignInAt: string;
  key: string;
  /** Whether it has been tried before, so that Resend may already have it. */
  isRepeat: boolean;
  deleteAt: number;
  tries: number;
};

/**
 * Emails everyone who has a Resume and hasn't signed in for 83 days, once until
 * they next sign in. What can't be sent is due again later. Someone with no known
 * last sign-in is never due.
 */
export async function sendWarnings() {
  // Looked up one at a time, because Users can sign in or delete things while an
  // email is being sent. Each one is recorded first, and so isn't due again.
  for (let warning = nextWarning(); warning; warning = nextWarning()) {
    if (claim(warning)) {
      const result = await send(warning);
      // The others would be refused too.
      if (result === "too-many-emails") return;
    }
    await sleep(PAUSE_BETWEEN_EMAILS);
  }
}

async function send(warning: Warning): Promise<"too-many-emails" | "done"> {
  try {
    await sendEmail({ ...emailFor(warning), idempotencyKey: warning.key });
  } catch (error) {
    // These errors are safe to log.
    console.error(
      `A warning before deleting a Resume could not be sent, so the Resume stays for now. Tries so far: ${warning.tries}. ${error instanceof Error ? error.message : ""}`,
    );
    if (!(error instanceof EmailRefused)) return "done";
    // An earlier try may still have arrived, so keep to the same email then.
    if (!warning.isRepeat) replaceEmailLater(warning);
    return error.status === 429 ? "too-many-emails" : "done";
  }
  recordSent(warning);
  return "done";
}

function nextWarning(): Warning | null {
  const now = Date.now();
  // Better Auth stores times as ISO 8601 in UTC, so their order is that of time.
  const row = database()
    .prepare(
      `SELECT user.id, user.email, user.lastSignInAt,
         warning.email_key, warning.delete_at, warning.first_tried_at, warning.tries
       FROM user
       JOIN resume ON resume.user_id = user.id
       LEFT JOIN deletion_warning AS warning
         ON warning.user_id = user.id
         AND warning.last_sign_in_at = user.lastSignInAt
       WHERE user.lastSignInAt <= ?
         AND (warning.user_id IS NULL
           OR warning.sent_at IS NULL AND warning.next_try_at <= ?)
       ORDER BY user.lastSignInAt LIMIT 1`,
    )
    .get(new Date(now - WARN_AFTER).toISOString(), now);
  if (!row) return null;

  const lastSignInAt = String(row.lastSignInAt);
  // Resend may have the last email although it didn't say so. Within a day, the
  // same one can be sent again without arriving twice.
  const isRepeat =
    row.email_key !== null && now - Number(row.first_tried_at) < REUSE_KEY_FOR;
  return {
    userId: String(row.id),
    email: String(row.email),
    lastSignInAt,
    isRepeat,
    key: isRepeat
      ? String(row.email_key)
      : `resume-analyzer-deletion-${randomUUID()}`,
    deleteAt: isRepeat
      ? Number(row.delete_at)
      : toNextMinute(
          Math.max(Date.parse(lastSignInAt) + DELETE_AFTER, now + NOTICE),
        ),
    tries: Number(row.tries ?? 0) + 1,
  };
}

/**
 * Notes that an email is about to be sent, and when to try again if nothing more
 * is heard of it. False means that another copy of the app has just done so.
 */
function claim(warning: Warning): boolean {
  const { userId, lastSignInAt, key, deleteAt, tries } = warning;
  const now = Date.now();
  const { changes } = database()
    .prepare(
      `INSERT INTO deletion_warning
         (user_id, last_sign_in_at, email_key, delete_at, first_tried_at, next_try_at, tries)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id) DO UPDATE SET
         last_sign_in_at = excluded.last_sign_in_at,
         email_key = excluded.email_key,
         delete_at = excluded.delete_at,
         first_tried_at = iif(email_key IS excluded.email_key,
           first_tried_at, excluded.first_tried_at),
         next_try_at = excluded.next_try_at,
         tries = excluded.tries,
         sent_at = NULL
       WHERE last_sign_in_at <> excluded.last_sign_in_at
         OR sent_at IS NULL AND next_try_at <= excluded.first_tried_at`,
    )
    .run(userId, lastSignInAt, key, deleteAt, now, now + WAIT_AFTER_NO_ANSWER, tries);
  return changes === 1;
}

/** The 7 days count from now, however long ago the email was first tried. */
function recordSent({ key }: Warning) {
  const now = Date.now();
  database()
    .prepare(
      `UPDATE deletion_warning SET sent_at = ?, delete_at = max(delete_at, ?)
       WHERE email_key = ?`,
    )
    .run(now, now + NOTICE, key);
}

/**
 * For an email that was never sent. The next one has a new date, and comes later
 * the more often this has happened, because Resend may always refuse the address.
 */
function replaceEmailLater({ key, tries }: Warning) {
  const wait = Math.min(2 ** (tries - 1) * HOUR, LONGEST_WAIT_AFTER_REFUSAL);
  database()
    .prepare(
      "UPDATE deletion_warning SET email_key = NULL, next_try_at = ? WHERE email_key = ?",
    )
    .run(Date.now() + wait, key);
}

/** Users who were warned at least 7 days ago and haven't signed in since. */
export function usersToForget(): string[] {
  return database()
    .prepare(
      `SELECT user.id FROM user
       JOIN resume ON resume.user_id = user.id
       JOIN deletion_warning AS warning
         ON warning.user_id = user.id
         AND warning.last_sign_in_at = user.lastSignInAt
       WHERE warning.sent_at IS NOT NULL AND warning.delete_at <= ?`,
    )
    .all(Date.now())
    .map(({ id }) => String(id));
}

/**
 * Forgets warnings whose User has signed in since or has no Resume any more, and
 * returns how many there were.
 */
export function deleteStaleWarnings(): number {
  const { changes } = database()
    .prepare(
      `DELETE FROM deletion_warning WHERE NOT EXISTS (
         SELECT 1 FROM user JOIN resume ON resume.user_id = user.id
         WHERE user.id = deletion_warning.user_id
           AND user.lastSignInAt = deletion_warning.last_sign_in_at
       )`,
    )
    .run();
  return Number(changes);
}

const toNextMinute = (time: number) => Math.ceil(time / MINUTE) * MINUTE;

/** Depends on nothing that changes between tries, or Resend refuses a repeat. */
function emailFor({ email, lastSignInAt, deleteAt }: Warning) {
  const date = (time: number | string) =>
    new Date(time).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    });
  const time = new Date(deleteAt).toISOString().slice(11, 16);
  return {
    to: email,
    subject: "Your Resume will soon be deleted from Resume Analyzer",
    text: [
      `You last signed in to Resume Analyzer on ${date(lastSignInAt)}. We don't keep a Resume that seems forgotten, so we'll permanently delete your PDF and its Analysis after ${date(deleteAt)} at ${time} UTC. Your account stays.`,
      "To keep your Resume, sign in before then:",
      `${settings().publicOrigin}${BASE_PATH}/sign-in`,
      "If you don't need it any more, you don't have to do anything.",
    ].join("\n\n"),
  };
}
