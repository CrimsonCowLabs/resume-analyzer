import { migrateAccountTables } from "../accounts/auth";
import { cleanUpResumes } from "../resumes";
import { startRetention } from "../retention";
import { recordPeerAddresses } from "./client-address";
import { installAdjustableClock } from "./clock";
import { eraseDeletedRows, migrateAppTables } from "./database";
import { settings, SettingsError } from "./settings";

/** Gets everything ready before the first request, or stops the process. */
export async function start() {
  try {
    const { testSupportDir } = settings();
    if (testSupportDir) installAdjustableClock(testSupportDir);
    recordPeerAddresses();
    await migrateAccountTables();
    migrateAppTables();
    await cleanUpResumes();
    // For what an earlier version, or a deletion that was cut off, left behind.
    await eraseDeletedRows();
    startRetention();
  } catch (error) {
    console.error(error instanceof SettingsError ? error.message : error);
    process.exit(1);
  }
}
