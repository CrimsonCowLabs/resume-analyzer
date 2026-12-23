import { randomUUID } from "node:crypto";
import { renameSync, statSync } from "node:fs";
import {
  mkdir,
  open,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import type { Analysis, ParsedProfile } from "../analysis";
import { database, eraseDeletedRows, transaction } from "../server/database";
import { errorCode, keepTrying } from "../server/keep-trying";
import { once } from "../server/once";
import { settings } from "../server/settings";
import { stopRefresh } from "./refreshes";
import { stopUpload, uploadStopped } from "./uploads";

/**
 * An Analysis that may be from an older version. The first had no Parsed
 * Profile, and the next had only contact details in it.
 */
export type SavedAnalysis = Omit<Analysis, "parsedProfile" | "seemsEnglish"> &
  Partial<Pick<Analysis, "seemsEnglish">> & {
    parsedProfile?: SavedProfile;
  };

export type SavedProfile = Pick<ParsedProfile, "contact"> & Partial<ParsedProfile>;

/**
 * Each Resume has a directory of its own, holding the PDF, its Analysis and how
 * often newer rules have been tried on it. The database only records which User it
 * belongs to. That keeps everything a Resume says out of the database, and so out
 * of any backup of it.
 *
 * A Resume exists for as long as the database has it. A directory without a
 * record belongs to an upload that hasn't finished, or is left over from one that
 * was cut off or from a Resume that has been replaced or deleted.
 */
const inResumes = (...names: string[]) =>
  // Without the comment, the build takes these for files of the project's own.
  path.join(/* turbopackIgnore: true */ settings().dataDir, "resumes", ...names);
const pdfFile = (id: string) => inResumes(id, "resume.pdf");
const analysisFile = (id: string) => inResumes(id, "analysis.json");
const unfinishedFile = (id: string) => inResumes(id, "analysis.json.new");
const triesFile = (id: string) => inResumes(id, "tries.json");

/** The id of a User's Resume, or null. It changes whenever the PDF does. */
export function resumeIdOf(userId: string): string | null {
  const row = database()
    .prepare("SELECT id FROM resume WHERE user_id = ?")
    .get(userId);
  return row ? String(row.id) : null;
}

/** Returns null if the Resume has just been replaced or deleted. */
export async function readAnalysis(id: string): Promise<SavedAnalysis | null> {
  const json = await readIfCurrent(id, analysisFile(id));
  if (json === null) return null;
  try {
    return JSON.parse(json.toString("utf8"));
  } catch {
    // The original error quotes the Analysis, and this one gets logged.
    throw new Error("A stored Analysis is damaged.");
  }
}

/** Returns null if the Resume has just been replaced or deleted. */
export const readResumePdf = (id: string) => readIfCurrent(id, pdfFile(id));

/** The Resume can go while its file is being read, which isn't an error. */
async function readIfCurrent(id: string, file: string): Promise<Buffer | null> {
  const isCurrent = () =>
    database().prepare("SELECT 1 FROM resume WHERE id = ?").get(id) !== undefined;
  try {
    const contents = await readFile(file);
    return isCurrent() ? contents : null;
  } catch (error) {
    if (!isCurrent()) return null;
    throw error;
  }
}

// Flushed to the disk, so that a power cut can't leave a record without its files.
const privateFile = { mode: 0o600, flush: true };

/**
 * Saves a Resume in place of the one with the id `replaces`, or as the User's
 * first if that is null. It happens completely or not at all. If that isn't what
 * the User has by now, or their account has gone, nothing changes and the result
 * is false. Afterwards, `hasLeftovers()` tells whether a file that is no longer
 * wanted couldn't be removed yet.
 */
export async function saveResume(
  userId: string,
  pdf: Uint8Array,
  analysis: Analysis,
  replaces: string | null,
): Promise<boolean> {
  const id = randomUUID();
  let saved = false;
  try {
    await mkdir(inResumes(id), { recursive: true, mode: 0o700 });
    await writeFile(pdfFile(id), pdf, privateFile);
    await writeFile(analysisFile(id), JSON.stringify(analysis), privateFile);
    await flushDirectory(inResumes(id));
    await flushDirectory(inResumes());
    saved = record(userId, id, replaces);
    return saved;
  } finally {
    if (!saved) leftovers().set(id, userId);
    else if (replaces) leftovers().set(replaces, userId);
    await removeLeftovers(userId);
  }
}

/**
 * Saves a new Analysis of the Resume with this id over the old one. It happens
 * completely or not at all. If that isn't the User's Resume any more, nothing
 * changes and the result is false.
 */
export async function saveAnalysis(
  userId: string,
  id: string,
  analysis: Analysis,
): Promise<boolean> {
  // In the Resume's own directory, so that it goes when the Resume does.
  const unfinished = unfinishedFile(id);
  try {
    await writeFile(unfinished, JSON.stringify(analysis), privateFile);
    if (resumeIdOf(userId) !== id) return false;
    // Nothing can be deleted between that check and this.
    renameSync(unfinished, analysisFile(id));
    await flushDirectory(inResumes(id));
    return true;
  } catch (error) {
    if (resumeIdOf(userId) !== id) return false;
    throw error;
  } finally {
    await rm(unfinished, { force: true }).catch(() => {});
  }
}

/** How often this version of the rules has been tried on a stored Resume. */
export async function readTries(id: string, rulesVersion: number): Promise<number> {
  try {
    const tries = JSON.parse(await readFile(triesFile(id), "utf8"));
    return tries.rulesVersion === rulesVersion ? Number(tries.count) : 0;
  } catch {
    // There have been none, or a sudden stop cut the file off.
    return 0;
  }
}

/** Kept beside the Resume, so that it goes when the Resume does. */
export const writeTries = (id: string, rulesVersion: number, count: number) =>
  writeFile(triesFile(id), JSON.stringify({ rulesVersion, count }), privateFile);

/** The one step that makes a new Resume the User's own, and the old one not. */
function record(userId: string, id: string, replaces: string | null): boolean {
  const { changes } =
    replaces === null
      ? database()
          .prepare(
            `INSERT INTO resume (id, user_id) SELECT ?, id FROM user WHERE id = ?
             ON CONFLICT (user_id) DO NOTHING`,
          )
          .run(id, userId)
      : database()
          .prepare("UPDATE resume SET id = ? WHERE user_id = ? AND id = ?")
          .run(id, userId, replaces);
  return changes === 1;
}

/** Writing a file doesn't make sure that its name in the directory lasts. */
async function flushDirectory(directory: string) {
  const handle = await open(directory);
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/**
 * "incomplete" means that nobody can open the Resume or account any more, but
 * that something of it couldn't be removed from the disk yet. That is tried again
 * later, and whenever the app starts.
 */
export type Deletion = "deleted" | "incomplete";

/**
 * Deletes the Resume with this id, and stops any upload that was replacing it and
 * any new Analysis of it. If the User has a different one by now, that is kept and
 * the result is "changed".
 */
export async function deleteResume(
  userId: string,
  id: string,
): Promise<Deletion | "changed"> {
  const { changes } = database()
    .prepare("DELETE FROM resume WHERE user_id = ? AND id = ?")
    .run(userId, id);
  if (changes === 1) {
    leftovers().set(id, userId);
    stopUpload(userId);
  } else if (resumeIdOf(userId)) {
    return "changed";
  } else if (leftovers().has(id)) {
    // Already deleted, perhaps in another tab, but not completely. Since a
    // restart, nothing says whose it was.
    leftovers().set(id, userId);
  }
  return finishDeleting(userId);
}

/**
 * Deletes the Resumes of several Users as `deleteResume` does, all in one go. By
 * the time this returns its promise, nobody can open them, and what remains is to
 * remove them from the disk.
 */
export async function deleteResumesOf(userIds: string[]): Promise<Deletion> {
  const deleted = database()
    .prepare(
      `DELETE FROM resume WHERE user_id IN (SELECT value FROM json_each(?))
       RETURNING id, user_id`,
    )
    .all(JSON.stringify(userIds));
  for (const { id, user_id } of deleted) {
    leftovers().set(String(id), String(user_id));
    stopUpload(String(user_id));
  }
  return finishDeleting(...userIds);
}

/**
 * Deletes a User with their Resume. `deleteRecords` must delete everything else
 * that the database has about them, and must not wait for anything. If it throws,
 * nothing is deleted.
 */
export async function deleteWithResume(
  userId: string,
  deleteRecords: () => void,
): Promise<Deletion> {
  const id = transaction(() => {
    const current = resumeIdOf(userId);
    deleteRecords();
    return current;
  });
  if (id) leftovers().set(id, userId);
  stopUpload(userId);
  return finishDeleting(userId);
}

/** Never throws, because by now the deletion can't be undone. */
async function finishDeleting(...userIds: string[]): Promise<Deletion> {
  await Promise.all(userIds.flatMap((id) => [uploadStopped(id), stopRefresh(id)]));
  for (const id of userIds) await removeLeftovers(id);
  const erased = await eraseDeletedRows();
  return erased && !userIds.some(hasLeftovers) ? "deleted" : "incomplete";
}

/** Directories that are to be removed, and whose they were, if that is known. */
const leftovers = () => once("leftovers", () => new Map<string, string | null>());

/** Whether a User's files couldn't be removed yet. That is tried again later. */
export const hasLeftovers = (userId: string) =>
  [...leftovers().values()].includes(userId);

/**
 * Removes one User's leftovers, or everyone's, and returns whether there are none
 * left at all. What fails is tried again later.
 */
async function removeLeftovers(userId?: string): Promise<boolean> {
  let failed = false;
  for (const [id, owner] of [...leftovers()]) {
    if (userId !== undefined && owner !== userId) continue;
    try {
      await rm(inResumes(id), { recursive: true, force: true });
      leftovers().delete(id);
    } catch (error) {
      failed = true;
      console.error(
        `The files of a Resume could not be removed yet (${errorCode(error)}).`,
      );
    }
  }
  if (failed) keepTrying("remove-leftovers", () => removeLeftovers());
  return leftovers().size === 0;
}

/**
 * Puts right anything a sudden stop left half done. Only for use before the app
 * takes requests, because an upload in progress looks like one that was cut off.
 */
export async function cleanUpResumes() {
  await mkdir(inResumes(), { recursive: true, mode: 0o700 });
  const found = new Set(await readdir(inResumes()));
  for (const row of database().prepare("SELECT id FROM resume").all()) {
    const id = String(row.id);
    if (exists(pdfFile(id)) && exists(analysisFile(id))) {
      found.delete(id);
      // If this fails, the next new Analysis or a deletion still removes it.
      await rm(unfinishedFile(id), { force: true }).catch(() => {});
    } else {
      // Such as after restoring a backup, which holds no Resumes. The User can
      // then upload again.
      database().prepare("DELETE FROM resume WHERE id = ?").run(id);
    }
  }
  for (const id of found) leftovers().set(id, null);
  await removeLeftovers();
}

/** Throws if it can't tell, because a Resume that seems missing is deleted. */
const exists = (file: string) =>
  statSync(file, { throwIfNoEntry: false }) !== undefined;
