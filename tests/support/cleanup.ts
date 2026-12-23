import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect } from "@playwright/test";
import type { RunningApp } from "./start-app";

export const HOUR = 60 * 60 * 1000;
export const DAY = 24 * HOUR;

/** Opens the app's database beside the app, for what no page can show or do. */
export function withDatabase<T>(dataDir: string, work: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(path.join(dataDir, "resume-analyzer.db"), {
    timeout: 5_000,
  });
  try {
    return work(db);
  } finally {
    db.close();
  }
}

/**
 * Moves the clock forward, by at least an hour, and waits until the cleanup that
 * this makes due has finished. The last thing a cleanup does is to clear expired
 * requests, so one that is put there first shows when that is.
 */
export async function passTime(app: RunningApp, milliseconds: number) {
  withDatabase(app.dataDir, (db) =>
    db.exec(
      `INSERT INTO verification (id, identifier, value, expiresAt, createdAt, updatedAt)
       VALUES ('marker', 'marker', '', '2000-01-01', '2000-01-01', '2000-01-01')`,
    ),
  );
  await app.advanceClock(milliseconds);
  await expect
    .poll(
      () =>
        withDatabase(
          app.dataDir,
          (db) =>
            db.prepare("SELECT id FROM verification WHERE id = 'marker'").all().length,
        ),
      { timeout: 20_000 },
    )
    .toBe(0);
}
