import { readAnalysis, readResumePdf, readTries, resumeIdOf, saveAnalysis, writeTries } from ".";
import { RULES_VERSION } from "../analysis";
import { analysisIsBusy, runAnalysis } from "../analysis-runner";
import { errorCode } from "../server/keep-trying";
import { refreshes, type RefreshResult } from "./refreshes";
import { isUploading } from "./uploads";

/**
 * How often one version of the rules is tried on a Resume. Running out of time or
 * memory can be down to a busy server, but a PDF that always fails must not take
 * up a place for 30 seconds on every visit.
 */
const MAX_TRIES = 3;

/** "gave-up" means that the Analysis is old and will stay so under these rules. */
export type Freshness = "current" | "due" | "gave-up";

/**
 * Whether a saved Analysis is to be made again. One made by newer rules is not:
 * after a rollback, the better one stays, and nothing goes back and forth.
 */
export async function freshnessOf(
  userId: string,
  id: string,
  analysis: { rulesVersion: number },
): Promise<Freshness> {
  if (analysis.rulesVersion >= RULES_VERSION) return "current";
  // The last try may be the one in progress.
  if (refreshes().has(userId)) return "due";
  if ((await readTries(id, RULES_VERSION)) < MAX_TRIES) return "due";
  // The last try may have worked since `analysis` was read. Then this one is due
  // to be replaced by what is there now, which takes no run.
  const latest = await readAnalysis(id);
  return latest && latest.rulesVersion >= RULES_VERSION ? "due" : "gave-up";
}

/**
 * Makes the Analysis of a User's Resume again if older rules made it. Whoever asks
 * while that is going on gets the same result. If it doesn't work out, the old
 * Analysis stays.
 */
export async function refreshAnalysis(
  userId: string,
  id: string,
): Promise<RefreshResult> {
  const analysis = await readAnalysis(id);
  if (!analysis) return "changed";
  const freshness = await freshnessOf(userId, id, analysis);
  if (freshness !== "due") return freshness === "current" ? "current" : "failed";

  // Nothing from here to where it is noted may wait, or two could start, or one
  // could start that a deletion doesn't know about.
  if (resumeIdOf(userId) !== id) return "changed";
  const running = refreshes().get(userId);
  if (running) return running.result;
  // One at a time for everyone, so that an upload can still get a place when many
  // Users return after the rules have changed.
  if (isUploading(userId) || refreshes().size > 0 || analysisIsBusy()) {
    return "busy";
  }
  const stop = new AbortController();
  const result = refresh(userId, id, stop.signal).finally(() =>
    refreshes().delete(userId),
  );
  refreshes().set(userId, { stop, result });
  return result;
}

async function refresh(
  userId: string,
  id: string,
  signal: AbortSignal,
): Promise<RefreshResult> {
  try {
    // One that has only just ended may have changed these.
    const [analysis, tries, pdf] = await Promise.all([
      readAnalysis(id),
      readTries(id, RULES_VERSION),
      readResumePdf(id),
    ]);
    if (!analysis || !pdf) return "changed";
    if (analysis.rulesVersion >= RULES_VERSION) return "current";
    if (tries >= MAX_TRIES) return "failed";

    // Counted before it starts, in case it takes the whole app down.
    await writeTries(id, RULES_VERSION, tries + 1);
    const result = await runAnalysis(pdf, signal);
    if (result.ok) {
      return (await saveAnalysis(userId, id, result.analysis)) ? "current" : "changed";
    }
    switch (result.reason) {
      case "cancelled":
        // The upload that stopped it may yet be rejected. This can't be used to
        // have any number of tries, because each takes an upload.
        await writeTries(id, RULES_VERSION, tries);
        return "changed";
      case "busy":
        await writeTries(id, RULES_VERSION, tries);
        return "busy";
      case "too-slow":
      case "crashed":
        return "failed";
      default:
        // The rules reject this PDF now, and would do so every time.
        await writeTries(id, RULES_VERSION, MAX_TRIES);
        return "failed";
    }
  } catch (error) {
    if (resumeIdOf(userId) !== id) return "changed";
    // The error itself could quote the Resume's id.
    console.error(`An Analysis could not be made again (${errorCode(error)}).`);
    return "failed";
  }
}
