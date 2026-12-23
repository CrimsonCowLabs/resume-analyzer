import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Analysis, ParsedProfile } from "../analysis";
import { database } from "../server/database";
import { settings } from "../server/settings";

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
 * Each Resume has a directory of its own, holding the PDF and its Analysis. The
 * database only records which User it belongs to. That keeps everything a
 * Resume says out of the database, and so out of any backup of it.
 *
 * A Resume exists once the database has it. A directory without a record is left
 * over from an upload that didn't finish.
 */
const inResumes = (...names: string[]) =>
  // Without the comment, the build takes these for files of the project's own.
  path.join(/* turbopackIgnore: true */ settings().dataDir, "resumes", ...names);
const pdfFile = (id: string) => inResumes(id, "resume.pdf");
const analysisFile = (id: string) => inResumes(id, "analysis.json");

/** The id of a User's Resume, or null. It changes whenever the PDF does. */
export function resumeIdOf(userId: string): string | null {
  const row = database()
    .prepare("SELECT id FROM resume WHERE user_id = ?")
    .get(userId);
  return row ? String(row.id) : null;
}

export async function readAnalysis(id: string): Promise<SavedAnalysis> {
  const json = await readFile(analysisFile(id), "utf8");
  try {
    return JSON.parse(json);
  } catch {
    // The original error quotes the Analysis, and this one gets logged.
    throw new Error("A stored Analysis is damaged.");
  }
}

export const readResumePdf = (id: string) => readFile(pdfFile(id));

/**
 * Saves a User's first Resume, completely or not at all. Returns false if they
 * have one already, which is left as it was.
 */
export async function saveResume(
  userId: string,
  pdf: Uint8Array,
  analysis: Analysis,
): Promise<boolean> {
  const id = randomUUID();
  // Flushed to the disk, so that a power cut can't leave a record without them.
  const options = { mode: 0o600, flush: true };
  let saved = false;
  try {
    await mkdir(inResumes(id), { recursive: true, mode: 0o700 });
    await writeFile(pdfFile(id), pdf, options);
    await writeFile(analysisFile(id), JSON.stringify(analysis), options);
    const { changes } = database()
      .prepare(
        "INSERT INTO resume (id, user_id) VALUES (?, ?) ON CONFLICT (user_id) DO NOTHING",
      )
      .run(id, userId);
    saved = changes === 1;
    return saved;
  } finally {
    if (!saved) await rm(inResumes(id), { recursive: true, force: true });
  }
}

/**
 * Puts right anything a sudden stop left half done. Only for use before the app
 * takes requests, because an upload in progress looks like one that was cut off.
 */
export async function cleanUpResumes() {
  await mkdir(inResumes(), { recursive: true, mode: 0o700 });
  const leftovers = new Set(await readdir(inResumes()));
  for (const row of database().prepare("SELECT id FROM resume").all()) {
    const id = String(row.id);
    if (existsSync(pdfFile(id)) && existsSync(analysisFile(id))) {
      leftovers.delete(id);
    } else {
      // Such as after restoring a backup, which holds no Resumes. The User can
      // then upload again.
      database().prepare("DELETE FROM resume WHERE id = ?").run(id);
    }
  }
  for (const leftover of leftovers) {
    await rm(inResumes(leftover), { recursive: true, force: true });
  }
}
