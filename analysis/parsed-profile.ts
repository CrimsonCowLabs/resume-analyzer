import { readContactDetails } from "./contact.ts";
import type { ParsedPdf } from "./read-pdf.ts";
import type { ParsedProfile } from "./types.ts";

/** Fills in the fields that a Generic ATS would, without guessing or repairing. */
export function parseProfile(pdf: ParsedPdf): ParsedProfile {
  return { contact: readContactDetails(pdf) };
}
