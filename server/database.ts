import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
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
];

/** The one connection that everything shares, Better Auth included. */
export const database = () =>
  once("database", () => {
    const { dataDir } = settings();
    mkdirSync(dataDir, { recursive: true });
    return new DatabaseSync(path.join(dataDir, "resume-analyzer.db"), {
      timeout: 5_000,
    });
  });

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
