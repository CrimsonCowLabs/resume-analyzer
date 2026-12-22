import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * Lets tests move the app's clock by writing a number of milliseconds to a
 * file. It replaces the global Date, so it covers libraries too. Timers such as
 * setTimeout keep real time.
 */
export function installAdjustableClock(directory: string) {
  mkdirSync(directory, { recursive: true });
  const file = path.join(directory, "clock-offset");
  const RealDate = Date;

  const now = () => {
    let offset = 0;
    try {
      offset = Number(readFileSync(file, "utf8"));
    } catch {
      // No test has moved the clock.
    }
    return RealDate.now() + offset;
  };

  globalThis.Date = new Proxy(RealDate, {
    construct: (target, args, newTarget) =>
      Reflect.construct(target, args.length > 0 ? args : [now()], newTarget),
    apply: () => new RealDate(now()).toString(),
    get: (target, property) =>
      property === "now" ? now : Reflect.get(target, property),
  });
}
