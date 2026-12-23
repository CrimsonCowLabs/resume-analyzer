import {
  couldBeName,
  GRADUATED,
  isBullet,
  isPlace,
  isProse,
  readEntryLines,
  splitAtCommas,
  splitLine,
  withoutPlace,
  wordFinder,
  type EntryDate,
  type EntryLines,
  type Part,
} from "./entries.ts";
import { found, known, missing, uncertain } from "./fields.ts";
import type { Section } from "./sections.ts";
import type { Education, Field } from "./types.ts";

/** Far more than anyone has. It limits what a hostile PDF can fill. */
const MAX_ENTRIES = 50;

/** Reads each school or degree in the sections about education, in order. */
export function readEducation(sections: Section[]): Education[] {
  return sections
    .filter(({ kind }) => kind === "education")
    .flatMap(({ lines }) => readSection(readEntryLines(lines, startsWithName)))
    .slice(0, MAX_ENTRIES);
}

const hasSchoolWord = wordFinder(`
  university college school academy institute institution polytechnic conservatory
  seminary uni universität université universidad
`);
const hasDegreeWord = wordFinder(`
  bachelor bachelors bachelor's bachelor’s master masters master's master’s doctor
  doctorate diploma degree certificate associate associate's associate’s phd dphil
  bsc bs ba bba bfa beng btech bed llb msc ms ma mba mfa meng mtech med mphil mph
  mpa llm md jd aa aas hnd hnc btec gcse gcses a-level a-levels baccalaureate ged
  nvq ab sb aos bsn msn edd dds dnp
`);

type Role = "school" | "degree" | "both" | "other";

function roleOf(text: string): Role {
  if (/\b(?:high|secondary) school (?:diploma|certificate)\b/i.test(text)) return "degree";
  const [isSchool, isDegree] = [hasSchoolWord(text), hasDegreeWord(text)];
  if (isSchool && isDegree) return "both";
  return isSchool ? "school" : isDegree ? "degree" : "other";
}

/** Whether some text starts with a school or a degree, however it goes on. */
const startsWithName = (text: string) =>
  !isBullet(text) &&
  text.length <= 150 &&
  roleOf(text.trim().split(/\s+/, 2).join(" ")) !== "other";

/** What else a line about a degree can say. */
const DETAIL =
  /\b(?:gpa|cum laude|honou?rs|dean['’]s list|list|awards?|prize|scholarships?|coursework|modules|thesis|dissertation|society|club)\b/i;

type Named = {
  text: string;
  role: Role;
  /** A degree without what follows its comma, which can be a subject or a school. */
  split?: { degree: string; rest: string };
};

type Entry = { parts: Named[]; date?: EntryDate };

function readSection(section: EntryLines): Education[] {
  const { lines, dates } = section;
  const entries: Entry[] = [];
  let entry: Entry = { parts: [] };
  const start = () => {
    if (entry.parts.length > 0 || entry.date) entries.push(entry);
    entry = { parts: [] };
  };
  const has = (role: Role) =>
    entry.parts.some((part) => part.role === role || part.role === "both");
  const hasSchool = () =>
    has("school") || entry.parts.some(({ role, split }) => role === "other" || split);
  const rolesOn = (line: number) => namedParts(section, line).map(({ role }) => role);

  for (const line of lines.keys()) {
    const parts = namedParts(section, line);
    const date = dates.find(({ firstLine }) => firstLine === line);
    // A date next to something else, such as an award, isn't the degree's.
    const isDetail = parts.length > 0 && parts.every(({ role }) => role === "other");
    const isEmpty = entry.parts.length === 0;

    const repeats = parts.some(
      ({ role }) => role !== "other" && (role === "both" ? !isEmpty : has(role)),
    );
    // A school whose name doesn't say so, above its degree.
    const opensNext =
      isDetail &&
      has("degree") &&
      hasSchool() &&
      line + 1 < lines.length &&
      rolesOn(line + 1).includes("degree") &&
      !rolesOn(line + 1).includes("school");
    // The dates at a school come before those of each degree there.
    const isDegreeThere =
      has("school") && !has("degree") && parts.some(({ role }) => role === "degree");
    if (repeats || opensNext || (date && entry.date && !isDetail && !isDegreeThere)) {
      start();
    }

    const canHaveDate = !entry.date || isDegreeThere;
    if (date && canHaveDate && (!isDetail || entry.parts.length === 0)) entry.date = date;
    if (!isDetail || entry.parts.length < 2) entry.parts.push(...parts);
  }
  start();

  // A school above several degrees is the first one's, and maybe the others'.
  let shared: string | undefined;
  return entries.flatMap((entry) => {
    const [first] = entry.parts;
    const isDegreeOnly =
      entry.parts.length === 1 && first?.role === "degree" && shared !== undefined;
    if (isDegreeOnly) {
      return [
        {
          school: uncertain(
            shared!,
            "It is written only above an earlier degree, so this one may be recorded without it.",
          ),
          degree: found(first.text),
          dates: readDates(entry.date),
        },
      ];
    }
    shared = first?.role === "school" && entry.parts.length > 1 ? first.text : undefined;
    return toEducation(entry);
  });
}

/** What a line names, without places, sentences and details such as grades. */
function namedParts(section: EntryLines, line: number): Named[] {
  let text = section.undated[line]!.trimEnd().replace(GRADUATED, "");
  // "Degree: BSc in Biology" names something, but "Coursework: Statistics" doesn't.
  const label = /^\s{0,99}(\p{L}[^:]{1,40}):\s/u.exec(text);
  if (label) {
    if (!/^graduated$/i.test(label[1]!.trim()) && roleOf(label[1]!) === "other") return [];
    if (DETAIL.test(label[1]!)) return [];
    text = text.replace(/^\s{0,99}(?:degree|school|graduated):/i, (prefix) =>
      " ".repeat(prefix.length),
    );
  }
  if (isProse(text) && !startsWithName(text)) return [];
  const undated = section.undated.with(line, text);
  return splitLine({ ...section, undated }, line, hasDegreeWord)
    .filter(
      (part) => !isPlace(part) || (couldBeName(part) && roleOf(part.text) !== "other"),
    )
    .map(withoutPlace)
    .flatMap((part) => namePieces(part));
}

/** Keeps "BSc, Biology" and "University of Example, Sampletown" together. */
function namePieces(part: Part): Named[] {
  const named: (Named & { start: number })[] = [];
  let from = 0;
  for (const piece of splitAtCommas(part)) {
    const start = part.text.indexOf(piece.text, from);
    from = start + piece.text.length;
    const role = roleOf(piece.text);
    if (role === "other" && DETAIL.test(piece.text)) continue;
    const last = named.at(-1);
    if (last && last.role !== "other" && (role === "other" || role === last.role)) {
      if (last.role === "degree" && role === "other") {
        last.split ??= { degree: last.text, rest: piece.text };
      }
      last.text = part.text.slice(last.start, from);
    } else {
      named.push({ text: piece.text, role, start });
    }
  }
  return named.flatMap(splitAtFrom);
}

/** Splits "BA in English from University of Example". */
function splitAtFrom({ text, role, split }: Named): Named[] {
  const at = role === "both" || role === "degree" ? text.lastIndexOf(" from ") : -1;
  return at < 0
    ? [{ text, role, split }]
    : [text.slice(0, at), text.slice(at + 6)].map((side) => ({
        text: side.trim(),
        role: roleOf(side),
      }));
}

function toEducation({ parts, date }: Entry): Education[] {
  const both = parts.find(({ role }) => role === "both");
  const others = parts.filter(({ role }) => role === "other");
  let school = named(parts, "school");
  let degree = named(parts, "degree");
  if (both) {
    const problem = "The school and the degree run together, with nothing between them.";
    if (school.status === "missing") school = uncertain(both.text, problem);
    if (degree.status === "missing") degree = uncertain(both.text, problem);
  } else {
    const isUnclear = school.status === "missing" && degree.status === "missing";
    const problem = isUnclear
      ? "Nothing shows whether it is the school or the degree."
      : "Only its place in the text suggests what it is.";
    const split = parts.find((part) => part.role === "degree")?.split;
    if (school.status === "missing" && !others[0] && split) {
      degree = found(split.degree);
      school = uncertain(split.rest, problem);
    }
    if (school.status === "missing" && others[0]) {
      school = uncertain(others.shift()!.text, problem);
    }
    if (degree.status === "missing" && others[0]) {
      degree = uncertain(others.shift()!.text, problem);
    }
  }
  if (school.status === "missing" && degree.status === "missing") return [];
  return [{ school, degree, dates: readDates(date) }];
}

function named(parts: Named[], role: Role): Field {
  const part = parts.find((part) => part.role === role);
  return part ? found(part.text) : missing;
}

/** Shows a period as it is written, and doubts it when either end is unclear. */
function readDates(date?: EntryDate): Field {
  if (!date) return missing;
  const { from, to } = date;
  return known(date.text, from.problem ?? to?.problem);
}
