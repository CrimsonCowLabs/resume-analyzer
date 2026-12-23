import { once } from "../server/once";

/**
 * How making an Analysis again went. "busy" is worth trying again soon. "changed"
 * means that the Resume was replaced or deleted, or is about to be.
 */
export type RefreshResult = "current" | "failed" | "busy" | "changed";

type Refresh = { stop: AbortController; result: Promise<RefreshResult> };

/**
 * The Analyses being made again, by User. Apart from refresh.ts so that what
 * replaces or deletes a Resume can stop them. `result` never rejects.
 */
export const refreshes = () => once("refreshes", () => new Map<string, Refresh>());

/** Stops making a User's Analysis again, if that is going on, and waits until it has. */
export async function stopRefresh(userId: string): Promise<void> {
  const refresh = refreshes().get(userId);
  refresh?.stop.abort();
  await refresh?.result;
}
