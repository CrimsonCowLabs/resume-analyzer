import { findProblems } from "./findings.ts";
import { seemsEnglish } from "./language.ts";
import { parseProfile } from "./parsed-profile.ts";
import { readPdf } from "./read-pdf.ts";
import type { AnalysisResult } from "./types.ts";

export type * from "./types.ts";

/**
 * Increase this whenever a change to the rules, or to PDF.js, can change an
 * Analysis. Stored Analyses made by an older version are then made again.
 */
export const RULES_VERSION = 5;

export const MAX_PAGES = 10;

/**
 * Reads a PDF as a Generic ATS would. The same bytes always give the same
 * result, and a PDF that can't be analysed is a rejection, not an exception.
 */
export async function analyse(pdf: Uint8Array): Promise<AnalysisResult> {
  const read = await readPdf(pdf, MAX_PAGES);
  if (!read.ok) return read;

  const { parsed } = read;
  const parsedProfile = parseProfile(parsed);
  const isEnglish = seemsEnglish(parsed.text);
  return {
    ok: true,
    analysis: {
      rulesVersion: RULES_VERSION,
      pages: parsed.pages.map(({ width, height }) => ({ width, height })),
      extractedText: parsed.text,
      seemsEnglish: isEnglish,
      parsedProfile,
      findings: findProblems(parsed, parsedProfile, isEnglish),
    },
  };
}
