import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import { errorCode, keepTrying } from "./keep-trying";
import { once } from "./once";
import { settings } from "./settings";

/**
 * The app's tables, apart from those Better Auth looks after. Each entry runs
 * once, in order, and the database remembers how many it has had. Add to the
 * end, and never change an entry that has been released. An entry can refer to
 * Better Auth's tables, such as `user(id)`, because those are migrated first.
 */
const migrations = [
  `CREATE TABLE rate_limit_use (
    key TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX rate_limit_use_key ON rate_limit_use (key);
  CREATE INDEX rate_limit_use_expires_at ON rate_limit_use (expires_at);`,
  // The Resume itself is in files, which `resumes/` looks after.
  `CREATE TABLE resume (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL UNIQUE REFERENCES user(id) ON DELETE CASCADE
  ) STRICT;`,
  // Better Auth doesn't refuse a passkey that another User already has. With a
  // copy, someone could have that User sign in to the wrong account.
  `CREATE UNIQUE INDEX passkey_credential ON passkey (credentialID);`,
  // The warning before a User's forgotten Resume is deleted, which `retention/`
  // looks after. It counts only while `last_sign_in_at` is still their last
  // sign-in. Times are in milliseconds, except that one, which is a copy.
  `CREATE TABLE deletion_warning (
    user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
    last_sign_in_at TEXT NOT NULL,
    -- Null if the email was refused, and so the next try is a new one.
    email_key TEXT UNIQUE,
    -- As the email says, or later if it was sent late.
    delete_at INTEGER NOT NULL,
    first_tried_at INTEGER NOT NULL,
    next_try_at INTEGER NOT NULL,
    tries INTEGER NOT NULL,
    sent_at INTEGER
  ) STRICT;`,
];

/** The one connection that everything shares, Better Auth included. */
export const database = () =>
  once("database", () => {
    const { dataDir } = settings();
    mkdirSync(dataDir, { recursive: true });
    const db = new DatabaseSync(path.join(dataDir, "resume-analyzer.db"), {
      timeout: 5_000,
    });
    db.exec(`
      -- SQLite's default, set in case something changed it. A write-ahead log
      -- would keep copies of deleted rows until it was next emptied.
      PRAGMA journal_mode = DELETE;
      -- Overwrites what is deleted. eraseDeletedRows() does the rest.
      PRAGMA secure_delete = ON;
      -- Keeps the copy that VACUUM makes from being written anywhere else.
      PRAGMA temp_store = MEMORY;
    `);
    return db;
  });

/**
 * Makes sure that nothing deleted can still be read in the database's file, and
 * returns whether it could. If not, it is tried again later.
 *
 * `secure_delete` alone isn't enough: when SQLite moves rows between pages, it
 * can leave a copy in the unused part of a page, where a later deletion doesn't
 * reach. It also does nothing about rows deleted before it was turned on. VACUUM
 * builds the file again from the rows that are left. That takes a few
 * milliseconds, because the database holds no Resumes.
 */
export async function eraseDeletedRows(): Promise<boolean> {
  const db = database();
  // One of Better Auth's transactions may be open on this connection.
  for (let tries = 0; db.isTransaction && tries < 100; tries++) await sleep(20);
  try {
    db.exec("VACUUM");
    return true;
  } catch (error) {
    console.error(
      `Deleted rows could not be erased from the database yet (${errorCode(error)}).`,
    );
    keepTrying("erase-deleted-rows", eraseDeletedRows);
    return false;
  }
}

export function migrateAppTables() {
  const db = database();
  const row = db.prepare("PRAGMA user_version").get();
  const done = Number(row?.user_version);
  if (done > migrations.length) {
    throw new Error("The database was made by a newer version of the app.");
  }
  for (const [index, migration] of migrations.entries()) {
    if (index < done) continue;
    transaction(() => {
      db.exec(migration);
      db.exec(`PRAGMA user_version = ${index + 1}`);
    });
  }
}

/**
 * Runs `work` so that all or none of it applies. It must not wait for anything.
 * Better Auth's transactions use this connection too, so nothing slow, such as
 * sending email, may be awaited inside one: this would then fail to begin.
 */
export function transaction<T>(work: () => T): T {
  const db = database();
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
