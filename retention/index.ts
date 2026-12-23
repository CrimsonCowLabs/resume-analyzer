import { deleteExpiredRequests, deleteExpiredSessions } from "../accounts/auth";
import { inTurn } from "../accounts/in-turn";
import { deleteResumesOf } from "../resumes";
import { eraseDeletedRows } from "../server/database";
import { errorCode } from "../server/keep-trying";
import { once } from "../server/once";
import { deleteExpiredLimits } from "../server/rate-limit";
import { settings } from "../server/settings";
import { deleteStaleWarnings, HOUR, sendWarnings, usersToForget } from "./warnings";

/**
 * Starts the cleanup of forgotten Resumes and expired records. It runs now and
 * then every hour, not once a day, so that a Resume goes soon after the time that
 * its User was given. Every step looks up what is due and records what it did, so
 * running it again, or after days without the app, does no harm.
 */
export function startRetention() {
  const state = once("retention", () => ({ lastRun: 0, running: false }));
  const runIfDue = async () => {
    // Also when the clock has been put back, or it could take long to be due.
    const isDue = Math.abs(Date.now() - state.lastRun) >= HOUR;
    if (state.running || !isDue) return;
    state.running = true;
    state.lastRun = Date.now();
    await cleanUp();
    state.running = false;
  };
  // Timers keep real time when a test moves the clock, so look more often then.
  setInterval(runIfDue, settings().testSupportDir ? 250 : 60_000).unref();
  void runIfDue();
}

/** Never throws. A step that fails doesn't stop the others, and is due again. */
async function cleanUp() {
  await step("Forgotten Resumes could not be deleted", deleteForgottenResumes);
  await step("Warnings about deletion could not be sent", sendWarnings);
  await step("Expired records could not be deleted", deleteExpiredRecords);
}

async function step(problem: string, work: () => Promise<void>) {
  try {
    await work();
  } catch (error) {
    // Not the error itself, in case it says something about a User.
    console.error(
      `${problem}, and will be tried again in an hour (${errorCode(error)}).`,
    );
  }
}

async function deleteForgottenResumes() {
  // In turn, so that a sign-in that has begun counts, and none can come between
  // the look at who is due and the deletion. Sign-ins needn't wait for the files
  // to go, so that part isn't awaited there.
  const { users, deletion } = await inTurn(async () => {
    const users = usersToForget();
    return { users, deletion: users.length > 0 && deleteResumesOf(users) };
  });
  if (!deletion) return;
  const isIncomplete = (await deletion) === "incomplete";
  console.log(
    `Forgotten Resumes deleted: ${users.length}${isIncomplete ? ", not all of them completely yet" : ""}.`,
  );
}

async function deleteExpiredRecords() {
  const deleted =
    deleteStaleWarnings() +
    deleteExpiredLimits() +
    (await deleteExpiredSessions()) +
    (await deleteExpiredRequests());
  if (deleted > 0) await eraseDeletedRows();
}
