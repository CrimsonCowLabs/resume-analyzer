import { migrateAccountTables } from "../accounts/auth";
import { recordPeerAddresses } from "./client-address";
import { installAdjustableClock } from "./clock";
import { migrateAppTables } from "./database";
import { settings, SettingsError } from "./settings";

/** Gets everything ready before the first request, or stops the process. */
export async function start() {
  try {
    const { testSupportDir } = settings();
    if (testSupportDir) installAdjustableClock(testSupportDir);
    recordPeerAddresses();
    await migrateAccountTables();
    migrateAppTables();
  } catch (error) {
    console.error(error instanceof SettingsError ? error.message : error);
    process.exit(1);
  }
}
