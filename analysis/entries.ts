// What jobs and education have in common: lines that hold a few short parts,
// such as an employer, a place and dates.
import { findDates, type DateSpan } from "./dates.ts";
import { isRegion } from "./places.ts";
import type { SectionLine } from "./sections.ts";

/** A date that belongs to an entry, by the lines it starts and ends on. */
export type EntryDate = DateSpan & { firstLine: number; lastLine: number };

export type EntryLines = {
  lines: SectionLine[];
  /** Each line without the dates that belong to an entry. */
  undated: string[];
  dates: EntryDate[];
};

/** Longer lines are taken for sentences, whatever is in them. */
const MAX_ENTRY_LINE = 400;

/**
 * Tells dates that belong to an entry from those in sentences. `isName` knows
 * names that would otherwise read as sentences.
 */
export function readEntryLines(
  lines: SectionLine[],
  isName: (text: string) => boolean = () => false,
): EntryLines {
  const text = lines.map((line) => line.text).join("\n");
  const undated = lines.map((line) => line.text);
  const starts: number[] = [];
  let next = 0;
  for (const line of lines) {
    starts.push(next);
    next += line.text.length + 1;
  }

  const dates: EntryDate[] = [];
  let line = 0;
  for (const span of findDates(text)) {
    while (line + 1 < lines.length && starts[line + 1]! <= span.start) line++;
    let lastLine = line;
    while (lastLine + 1 < lines.length && starts[lastLine + 1]! < span.end) lastLine++;
    if (lines[line]!.text.length > MAX_ENTRY_LINE) continue;
    if (lines[lastLine]!.text.length > MAX_ENTRY_LINE) continue;
    const from = span.start - starts[line]!;
    const to = span.end - starts[lastLine]!;
    const before = lines[line]!.text.slice(0, from);
    const after = lines[lastLine]!.text.slice(to);
    const atGap = lines[line]!.gaps.includes(from);
    if (!isApart(before, after, atGap, isName)) continue;

    dates.push({ ...span, firstLine: line, lastLine });
    for (let at = line; at <= lastLine; at++) {
      undated[at] = blank(
        undated[at]!,
        at === line ? from : 0,
        at === lastLine ? to : undated[at]!.length,
      );
    }
  }
  return { lines, undated, dates };
}

/** What can come before a date that someone finished their education. */
export const GRADUATED =
  /(?:^|\s)(?:graduated|graduation|expected|completed|class of)(?:\s(?:in|date|graduation)){0,2}[\s:]{0,3}$/i;

/** Whether a date stands on its own, and not in a sentence. */
function isApart(
  before: string,
  after: string,
  atGap: boolean,
  isName: (text: string) => boolean,
): boolean {
  const lead = before.replace(/(?:^|\s)from\s$/i, "").replace(GRADUATED, "").trimEnd();
  const rest = after.trimStart();
  const isSentence =
    (isProse(lead) && !isName(lead)) ||
    /^\p{Ll}/u.test(rest) ||
    isProse(rest.replace(/^[)\]|,.;:\s–—-]+/, "")) ||
    /\s(?:from|in|since|between|during|by|of|and|for|until|at|the|over)$/i.test(lead);
  if (isSentence) return false;
  const isLast = /^[)\]|,.;\s]*$/.test(rest);
  const isBetween =
    (atGap || /[|,([•·:–—-]$/.test(lead)) && /^[|,)\]•·–—-]/.test(rest);
  return lead === "" || isLast || isBetween;
}

/** Replaces part of a line with spaces, and any brackets around it. */
function blank(line: string, start: number, end: number): string {
  const isInBrackets = /[([]\s?$/.test(line.slice(0, start)) && /^\s?[)\]]/.test(line.slice(end));
  const from = isInBrackets ? line.slice(0, start).search(/[([]\s?$/) : start;
  const to = isInBrackets ? end + line.slice(end).search(/[)\]]/) + 1 : end;
  return line.slice(0, from) + " ".repeat(to - from) + line.slice(to);
}

// ---- Kinds of line ----

const BULLET = /^\s*(?:[•·●▪◦‣⁃*○■□➤►✓✔❖»\uE000-\uF8FF–—-]|o\s(?=\p{Lu}))/u;

export const isBullet = (text: string) => BULLET.test(text);

const VERBS = new Set(
  "ran led built cut made wrote drove won grew kept held taught sold set oversaw took gave brought began was am were did met put rebuilt responsible worked manage develop maintain provide support ensure create perform handle prepare conduct collaborate participate deliver implement coordinate supervise operate oversee".split(
    " ",
  ),
);
/** Words like verbs that jobs, employers and degrees start with. */
const NOT_VERBS = new Set(
  "registered certified licensed chartered united allied advanced applied associated integrated embedded distributed qualified limited".split(
    " ",
  ),
);
const INSIDE_SENTENCES = /\s(?:a|an|the|with|to|by|from|across|my|our|their|using|into|per|including|i)\s/;

const MAX_HEADER_WORDS = 12;
const MAX_HEADER_LENGTH = 150;

/** Whether some text reads as a description, and not as a name or a title. */
export function isProse(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed === "") return false;
  if (trimmed.length > MAX_HEADER_LENGTH || isBullet(text)) return true;
  const words = trimmed.split(/\s+/);
  const first = words[0]!;
  return (
    words.length > MAX_HEADER_WORDS ||
    /^\p{Ll}/u.test(first) ||
    VERBS.has(first.toLowerCase()) ||
    (/^\p{Lu}\p{Ll}{2,20}ed$/u.test(first) && !NOT_VERBS.has(first.toLowerCase())) ||
    INSIDE_SENTENCES.test(trimmed) ||
    (/[.;:]$/.test(trimmed) && !/(?:\b(?:inc|ltd|co|corp|llc|jr|sr|u\.s|u\.k)|\.\p{L})\.$/iu.test(trimmed))
  );
}

// ---- Parts of a line ----

export type Part = {
  text: string;
  /** The line it is on. */
  line: number;
  /** What was taken for its town, though it could be a name instead. */
  town?: string;
};

const SEPARATORS =
  /[|•·●▪◦—\t]|\s[-–]\s|\s{2,}|\s(?:at|@)\s|\s\/\s/g;

/**
 * The parts of a line between strong separators and wide gaps. `isKnown` tells
 * titles or degrees, which are never the rest of a school's name.
 */
export function splitLine(
  { lines, undated }: EntryLines,
  line: number,
  isKnown: (text: string) => boolean,
): Part[] {
  const text = undated[line]!;
  const breaks = [
    ...[...text.matchAll(SEPARATORS)].map((match) => ({
      start: match.index,
      end: match.index + match[0].length,
    })),
    ...lines[line]!.gaps.map((gap) => ({ start: gap, end: gap })),
  ].sort((a, b) => a.start - b.start);
  const last = { start: text.length, end: text.length };

  const parts: Part[] = [];
  let from = 0;
  for (const [index, { start, end }] of [...breaks, last].entries()) {
    const next = breaks[index + 1] ?? last;
    const separator = text.slice(start, end);
    if (joins(text.slice(from, start), separator, text.slice(end, next.start), isKnown)) {
      continue;
    }
    const part = trim(text.slice(from, start));
    if (part) parts.push({ text: part, line });
    from = Math.max(from, end);
  }
  return parts;
}

const SCHOOL = /^\s?(?:the )?(?:\p{Lu}[\p{L}.'’&-]* ){0,4}(?:university|college|school|institute)\b/iu;

/** Whether a separator is inside a name, as in "University of Example at Sampletown". */
function joins(
  before: string,
  separator: string,
  after: string,
  isKnown: (text: string) => boolean,
): boolean {
  const left = before.slice(before.lastIndexOf(",") + 1);
  const right = after.split(",", 1)[0]!.trim();
  if (left.length > MAX_HEADER_LENGTH || right.length > MAX_HEADER_LENGTH) return false;
  // "Owner / Operator" is one title.
  if (separator === " / ") return isKnown(left) && isKnown(right);
  return (
    /^\s(?:at|[-–])\s$/.test(separator) &&
    SCHOOL.test(left) &&
    !isKnown(left) &&
    /^\p{Lu}[\p{L}.'’-]*(?: \p{Lu}[\p{L}.'’-]*){0,2}$/u.test(right) &&
    !isKnown(right) &&
    !isPlace({ text: after.trim() })
  );
}

const COMPANY_SUFFIX = /^(?:inc|llc|ltd|limited|plc|llp|corp|co|gmbh)\.?$/i;

/** Splits a part at its commas, except inside brackets and before "Inc.". */
export function splitAtCommas(part: Part): Part[] {
  const pieces: string[] = [];
  let depth = 0;
  let from = 0;
  for (let at = 0; at <= part.text.length; at++) {
    const letter = part.text[at];
    if (letter === "(") depth++;
    if (letter === ")") depth = Math.max(depth - 1, 0);
    if (letter !== undefined && (letter !== "," || depth > 0)) continue;
    const rest = part.text.slice(at + 1).trimStart();
    if (COMPANY_SUFFIX.test(rest.split(/[,\s]/, 1)[0]!)) continue;
    pieces.push(part.text.slice(from, at));
    from = at + 1;
  }
  return pieces.flatMap((piece) => {
    const text = trim(piece);
    return text ? [{ text, line: part.line }] : [];
  });
}

const trim = (text: string) =>
  text.replace(/^[\s,;:–—-]+/, "").trimEnd().replace(/[\s,;:–—-]{1,20}$/, "");

const POSTCODE = /\s(?:\d{5}(?:-\d{4})?|[A-Z]\d[A-Z] ?\d[A-Z]\d)$/;
const isRegionAndPostcode = (text: string) => isRegion(text.replace(POSTCODE, ""));

/** Towns with the same name as their state, or nearly. */
const isTownAndRegion = (text: string) => /^(?:new york|washington)$/i.test(text);

/** Whether some text is only a place, such as "Springfield, IL". */
export function isPlace({ text }: Pick<Part, "text">): boolean {
  if (/^(?:remote|hybrid|on-?site)$/i.test(text)) return true;
  if (isRegionAndPostcode(text)) return true;
  const pieces = text.split(",").map((piece) => piece.trim());
  if (pieces.length > 1) {
    return (
      pieces.length <= 3 &&
      pieces.slice(1).every(isRegionAndPostcode) &&
      // "Example Goods, New York, NY" is more than a place.
      !(pieces.length === 3 && isTownAndRegion(pieces[1]!))
    );
  }
  const place = text.replace(POSTCODE, "");
  return /^\p{Lu}[\p{L}.'’ -]{1,40} [A-Z]{2}$/u.test(place) && isRegion(place.slice(-2));
}

/**
 * Whether a place could be a name instead, such as "Example College, Ohio". A
 * state's letters after it show that it isn't, as in "College Station, TX".
 */
export const couldBeName = ({ text }: Part) =>
  !/\s[A-Z]{2}$/.test(text.replace(POSTCODE, ""));

/** Leaves out a place at the end, such as in "Example Goods, Springfield, IL". */
export function withoutPlace(part: Part): Part {
  let { text } = part;
  const cutLast = () => {
    const last = text.slice(text.lastIndexOf(",") + 1).trim();
    text = text.slice(0, Math.max(text.lastIndexOf(","), 0)).trimEnd();
    return last;
  };
  const cut: string[] = [];
  while (
    text.includes(",") &&
    isRegionAndPostcode(text.slice(text.lastIndexOf(",") + 1).trim())
  ) {
    cut.push(cutLast());
  }
  const first = cut.at(-1);
  if (!first) return part;
  const hasTown = cut.length > 1 && isTownAndRegion(first);
  // Without another comma, what is left is the name itself.
  if (hasTown || !text.includes(",")) return { ...part, text };
  const town = cutLast();
  // A state follows a town, but a country can follow an employer.
  const isState = /^[A-Z]{2}\b/.test(first) && !/^U[KS]\b/.test(first);
  return { ...part, text, ...(!isState && { town }) };
}

/** Makes a function that tells whether some text has a word from a list. */
export function wordFinder(words: string): (text: string) => boolean {
  const known = new Set(words.trim().split(/\s+/));
  return (text) =>
    text
      .toLowerCase()
      .split(/[^\p{L}\p{N}.'’-]+/u)
      .some((word) => known.has(word.replace(/^[.'’-]+|[.'’-]+$/g, "").replaceAll(".", "")));
}
