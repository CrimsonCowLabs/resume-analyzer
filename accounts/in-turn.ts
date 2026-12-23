import { once } from "../server/once";

const last = () => once("accounts-in-turn", () => ({ work: Promise.resolve() }));

/**
 * Runs work on accounts one piece at a time. Better Auth signs someone in in
 * several steps. If their account were deleted between two of them, it could be
 * created again. For use in this module and in `retention/` only, and never around
 * anything slow such as sending email.
 */
export function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const result = last().work.then(work);
  last().work = result.then(
    () => {},
    () => {},
  );
  return result;
}
