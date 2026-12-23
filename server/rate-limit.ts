import { createHmac } from "node:crypto";
import { database, transaction } from "./database";
import { settings } from "./settings";

export type Limit = {
  /** What is limited and for whom. Only a keyed hash of it is stored. */
  key: string;
  max: number;
  windowMinutes: number;
};

/** Returns how many there were. */
export const deleteExpiredLimits = () =>
  Number(
    database()
      .prepare("DELETE FROM rate_limit_use WHERE expires_at <= ?")
      .run(Date.now()).changes,
  );

/**
 * Uses up one of each limit, or none of them if any has run out, and says which
 * happened. Refused attempts don't count, so a limit always frees up in time.
 */
export function consumeLimits(limits: Limit[]): boolean {
  const db = database();
  const now = Date.now();
  const hashed = limits.map((limit) => ({
    ...limit,
    key: createHmac("sha256", settings().authSecret)
      .update(limit.key)
      .digest("base64url"),
  }));

  return transaction(() => {
    deleteExpiredLimits();
    const count = db.prepare(
      "SELECT count(*) AS used FROM rate_limit_use WHERE key = ?",
    );
    if (hashed.some(({ key, max }) => Number(count.get(key)?.used) >= max)) {
      return false;
    }
    const use = db.prepare("INSERT INTO rate_limit_use VALUES (?, ?)");
    for (const { key, windowMinutes } of hashed) {
      use.run(key, now + windowMinutes * 60_000);
    }
    return true;
  });
}
