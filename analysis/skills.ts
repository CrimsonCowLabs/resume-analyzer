import { isBullet } from "./entries.ts";
import { found, uncertain } from "./fields.ts";
import type { Section, SectionLine } from "./sections.ts";
import type { KnownField } from "./types.ts";

/** Far more than anyone lists. It limits what a hostile PDF can fill. */
const MAX_SKILLS = 300;

/** Longer ones read as sentences. */
const MAX_WORDS = 6;

/** Reads the skills in every section about them, each of them once. */
export function readSkills(sections: Section[]): KnownField[] {
  const skills = new Map<string, KnownField>();
  for (const { lines, isMixed } of sections.filter(({ kind }) => kind === "skills")) {
    for (const text of joinLines(lines).flatMap(splitList)) {
      if (skills.has(text)) continue;
      skills.set(
        text,
        isMixed
          ? uncertain(text, "Its heading covers more than skills, so it may not be one.")
          : toSkill(text),
      );
    }
  }
  return [...skills.values()].slice(0, MAX_SKILLS);
}

function toSkill(text: string): KnownField {
  if (text.includes("\n")) {
    return uncertain(text, "It is split over two lines, so it could be recorded as two skills.");
  }
  return text.split(/\s+/).length > MAX_WORDS
    ? uncertain(text, "It reads as a sentence and not as a skill.")
    : found(text);
}

/** How much of the widest line another must fill to be a full one. */
const FULL = 0.9;

/** Puts lines together when a list with commas goes on in the next one. */
function joinLines(lines: SectionLine[]): string[] {
  const left = 0.05;
  const widest = Math.max(...lines.map(({ right }) => right));
  const joined: string[] = [];
  for (const [index, line] of lines.entries()) {
    const text = markGaps(line);
    const before = lines[index - 1];
    const goesOn =
      before !== undefined &&
      /[,;]/.test(before.text) &&
      !/[,;]\s*$/.test(before.text) &&
      !isBullet(line.text) &&
      !LABEL.test(line.text) &&
      (/^\s*\p{Ll}/u.test(line.text) ||
        // Only where the page has no room for more, not after a short line.
        (before.right > 0.8 && before.right - left > FULL * (widest - left)));
    if (goesOn) joined[joined.length - 1] += `\n${text}`;
    else joined.push(text);
  }
  return joined;
}

/** Puts a tab in each wide gap, such as between columns of skills. */
function markGaps({ text, gaps }: SectionLine): string {
  const ends = [...gaps, text.length];
  return ends.map((end, index) => text.slice(ends[index - 1] ?? 0, end)).join("\t");
}

/** A kind of skill in front of a list, such as "Tools:". */
const LABEL = /^\s{0,9}[^:,;|]{2,40}:(?:\s|$)/;
const LEADING_BULLET = /^\s*(?:[*○■□➤►✓✔❖»‣⁃\uE000-\uF8FF–—-]|o\s(?=\p{Lu}))\s*/u;

function splitList(line: string): string[] {
  const text = line.replace(LEADING_BULLET, "").replace(LABEL, "");
  const skills: string[] = [];
  let depth = 0;
  let from = 0;
  for (let at = 0; at <= text.length; at++) {
    const letter = text[at];
    if (letter === "(") depth++;
    if (letter === ")") depth = Math.max(depth - 1, 0);
    const isSeparator =
      letter === undefined ||
      /[|•·●▪◦\t]/.test(letter) ||
      (depth === 0 && (letter === "," || letter === ";")) ||
      (/\s/.test(letter) && text[at + 1] === " ");
    if (!isSeparator) continue;
    const skill = text.slice(from, at).trim().replace(/(?<=\p{L})\.$/u, "");
    if (/[\p{L}\p{N}]/u.test(skill)) skills.push(skill);
    from = at + 1;
  }
  return skills;
}
