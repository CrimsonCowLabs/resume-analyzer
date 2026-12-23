import { readContactDetails } from "./contact.ts";
import { readEducation } from "./education.ts";
import { found, missing } from "./fields.ts";
import type { ParsedPdf } from "./read-pdf.ts";
import { readSections, type Section } from "./sections.ts";
import { readSkills } from "./skills.ts";
import type { OtherSection, ParsedProfile } from "./types.ts";
import { readWork } from "./work.ts";

/** Fills in the fields that a Generic ATS would, without guessing or repairing. */
export function parseProfile(pdf: ParsedPdf): ParsedProfile {
  const sections = readSections(pdf);
  return {
    contact: readContactDetails(pdf),
    work: readWork(sections).map(({ job }) => job),
    education: readEducation(sections),
    skills: readSkills(sections),
    otherSections: readOthers(sections),
  };
}

/** Far more than anyone has. It limits what a hostile PDF can fill. */
const MAX_OTHERS = 50;

/** Includes what else can be in a section such as "Education & Certifications". */
const readOthers = (sections: Section[]): OtherSection[] =>
  sections
    .filter(
      ({ kind, isMixed }) => kind === "other" || (kind === "education" && isMixed),
    )
    .slice(0, MAX_OTHERS)
    .map(({ heading, lines }) => ({
      heading,
      text:
        lines.length > 0
          ? found(lines.map(({ text }) => text.trim()).join("\n"))
          : missing,
    }));
