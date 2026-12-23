// Divides a resume into its sections. What the page draws, such as the size of
// the text and the gaps in it, helps to tell its lines apart.
import { findDates } from "./dates.ts";
import { readHeading, readLabelledList, type SectionKind } from "./headings.ts";
import type { ParsedPdf, TextRun } from "./read-pdf.ts";
import { toLines, type Line } from "./text.ts";

export type SectionLine = Line & {
  /** The same for lines that start in the same font and size. */
  style: string;
  fontSize: number;
  /** Places in the text where the page has a wide gap, as between columns. */
  gaps: number[];
  /** How far across the page it reaches, from 0 to 1. */
  right: number;
};

export type Section = {
  kind: SectionKind;
  /** As it is written. */
  heading: string;
  /** Whether its heading covers another kind of section too. */
  isMixed: boolean;
  lines: SectionLine[];
};

/** Everything under a heading. What comes before the first one is left out. */
export function readSections(pdf: ParsedPdf): Section[] {
  const lines = contentLines(pdf);
  const usualSize = median(lines.map(({ fontSize }) => fontSize));
  const sections: Section[] = [];
  let open: { section: Section; line: SectionLine } | undefined;

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    const heading = readHeading(line.text);
    const isPlain =
      /^\p{Ll}/u.test(line.text.trim()) && line.fontSize <= usualSize * 1.05;
    const isPartOfJob =
      heading?.isWithinJobs &&
      open?.section.kind === "work" &&
      (!looksLike(line, open.line) ||
        // Projects have dates of their own, but after others comes the next job.
        (!heading.isAboutProjects && hasPeriodNext(lines, index + 1)));
    if (heading && !isPlain && !isPartOfJob) {
      if (heading.isContinued && open?.section.kind === heading.kind) continue;
      const section: Section = {
        kind: heading.kind,
        heading: line.text.trim(),
        isMixed: heading.isMixed,
        lines: [],
      };
      sections.push(section);
      open = { section, line };
      continue;
    }

    const labelled = readLabelledList(line.text);
    // Among skills, "Languages:" can mean programming languages.
    const isKindOfSkill =
      open?.section.kind === "skills" &&
      (labelled?.kind === "skills" || /^languages$/i.test(labelled?.heading ?? ""));
    if (labelled && !isKindOfSkill) {
      const { kind, heading, listStart } = labelled;
      const list: SectionLine[] = [
        {
          ...line,
          start: line.start + listStart,
          text: line.text.slice(listStart),
          gaps: [],
        },
      ];
      // Only the rest of the list belongs to it, not what comes next.
      while (lines[index + 1] && continuesList(list.at(-1)!, lines[index + 1]!)) {
        list.push(lines[++index]!);
      }
      sections.push({ kind, heading, isMixed: false, lines: list });
      continue;
    }
    open?.section.lines.push(line);
  }
  return sections;
}

/** Whether there is a period between a line and the next heading. */
function hasPeriodNext(lines: SectionLine[], from: number): boolean {
  for (const { text } of lines.slice(from)) {
    if (readHeading(text)) return false;
    if (findDates(text).some(({ isRange }) => isRange)) return true;
  }
  return false;
}

/** Whether a list that is separated by commas goes on in the next line. */
const continuesList = (line: SectionLine, next: SectionLine) =>
  !readHeading(next.text) &&
  (/,\s*$/.test(line.text) ||
    (line.text.includes(",") && /^\s*\p{Ll}/u.test(next.text)));

/** Whether two headings are of the same rank, as far as their looks tell. */
function looksLike(a: SectionLine, b: SectionLine): boolean {
  const isUpper = ({ text }: Line) => text === text.toUpperCase();
  const hasColon = ({ text }: Line) => text.trim().endsWith(":");
  return (
    Math.abs(a.fontSize - b.fontSize) <= 0.03 * b.fontSize &&
    isUpper(a) === isUpper(b) &&
    hasColon(a) === hasColon(b)
  );
}

function median(values: number[]): number {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

// ---- Lines ----

/** A wide gap is this many times the size of the text. */
const WIDE_GAP = 2;

/** The lines with text in them, apart from page headers and footers. */
function contentLines(pdf: ParsedPdf): SectionLine[] {
  const { text, runs, pages } = pdf;
  let next = 0;
  const lines = toLines(text).flatMap((line) => {
    if (line.text.trim() === "") return [];
    const end = line.start + line.text.length;
    while (next < runs.length && runs[next]!.end <= line.start) next++;
    const drawn: TextRun[] = [];
    while (next < runs.length && runs[next]!.start < end) drawn.push(runs[next++]!);
    // A run can reach into the next line.
    if (drawn.length > 0 && drawn.at(-1)!.end > end) next--;
    return drawn.length > 0 ? [{ line, drawn }] : [];
  });

  const isFurniture = furnitureFinder(pdf, lines);
  return lines
    .filter((line) => !isFurniture(line))
    .map(({ line, drawn }) => {
      const { font, fontSize } = drawn[0]!;
      const gaps = drawn.slice(1).flatMap((run, index) => {
        const { region, page } = drawn[index]!;
        const gap = (run.region.x - region.x - region.width) * pages[page - 1]!.width;
        return gap > WIDE_GAP * run.fontSize ? [run.start - line.start] : [];
      });
      return {
        ...line,
        style: `${font}/${Math.round(fontSize * 2)}`,
        fontSize,
        gaps,
        right: Math.max(...drawn.map(({ region }) => region.x + region.width)),
      };
    });
}

type DrawnLine = { line: Line; drawn: TextRun[] };

/** How far from the top or bottom a page header or footer can be, in points. */
const FURNITURE_POINTS = 72;

const PAGE_NUMBER =
  /^\W{0,3}(?:page\s?)?\d{1,3}(?:\s?(?:of|\/)\s?\d{1,3})?\W{0,3}$|\bpage\s?\d{1,3}(?:\s?(?:of|\/)\s?\d{1,3})?\W{0,3}$/i;

/** Tells page headers, footers and page numbers from the content. */
function furnitureFinder(
  { runs, pages }: ParsedPdf,
  lines: DrawnLine[],
): (line: DrawnLine) => boolean {
  // Some programs mark a whole page as outside the content, which says nothing.
  const hasContent = runs.some((run) => !run.isArtifact);
  const isNearEdge = ({ drawn }: DrawnLine) =>
    drawn.every(({ page, region }) => {
      const share = FURNITURE_POINTS / (pages[page - 1]?.height || 1);
      return region.y + region.height <= share || region.y >= 1 - share;
    });
  const key = ({ line }: DrawnLine) => line.text.replace(/\d+/g, "").trim();

  const pagesWith = new Map<string, Set<number>>();
  for (const line of lines.filter(isNearEdge)) {
    const on = pagesWith.get(key(line)) ?? new Set();
    pagesWith.set(key(line), on.add(line.drawn[0]!.page));
  }
  const first = lines[0]?.line.text.trim() ?? "";

  return (line) => {
    if (hasContent && line.drawn.every(({ isArtifact }) => isArtifact)) return true;
    if (!isNearEdge(line)) return false;
    const text = line.line.text.trim();
    return (
      PAGE_NUMBER.test(text) ||
      (key(line).length > 3 && pagesWith.get(key(line))!.size > 1) ||
      // The name again, at the top of a later page.
      (line.drawn[0]!.page > 1 && first.length > 3 && text.startsWith(first))
    );
  };
}
