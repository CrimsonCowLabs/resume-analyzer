import { once } from "./once";

const FIRST_WAIT_SECONDS = 10;
const LONGEST_WAIT_SECONDS = 10 * 60;

const waiting = () => once("keep-trying", () => new Set<string>());

/**
 * Tries `work` again later, and then less and less often, until it returns true.
 * It must not throw. Work that is already waiting under this name isn't added
 * again. Nothing is remembered across a restart, so starting must cover it too.
 */
export function keepTrying(name: string, work: () => Promise<boolean>) {
  if (waiting().has(name)) return;
  waiting().add(name);
  const tryAfter = (seconds: number) => {
    setTimeout(async () => {
      if (await work()) waiting().delete(name);
      else tryAfter(Math.min(seconds * 2, LONGEST_WAIT_SECONDS));
    }, seconds * 1000).unref();
  };
  tryAfter(FIRST_WAIT_SECONDS);
}

/** What kind of error this is, for logs. Its message could name a file. */
export const errorCode = (error: unknown) =>
  error instanceof Error && "code" in error ? String(error.code) : "unknown error";
