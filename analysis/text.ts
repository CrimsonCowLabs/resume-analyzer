// How the text of a resume is divided. Shared by everything that fills in the
// Parsed Profile.

export type Line = { start: number; text: string };

export function toLines(text: string): Line[] {
  let start = 0;
  return text.split("\n").map((line) => {
    const result = { start, text: line };
    start += line.length + 1;
    return result;
  });
}

/** Finds the line that a place in the text is on. */
export function lineFinder(text: string): (at: number) => Line {
  const lines = toLines(text);
  return (at) => {
    let low = 0;
    let high = lines.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (lines[middle]!.start <= at) low = middle;
      else high = middle - 1;
    }
    return lines[low]!;
  };
}

const HEADING =
  /^(?:(?:work|professional|employment|relevant|technical|key|core|career|academic|personal) )?(?:experience|employment|history|work history|education|qualifications|skills|competencies|summary|profile|objective|projects|certifications|publications|languages|interests|awards|references|volunteering)\s?:?$/i;

const MAX_TOP_LINES = 12;

/** Whether a line is the heading of a section other than the contact details. */
export const isHeading = (line: string) => HEADING.test(line.trim());

/** The lines before the first section, without empty ones. */
export function topLines(text: string): Line[] {
  const lines = toLines(text).filter((line) => line.text.trim() !== "");
  const heading = lines.findIndex((line) => isHeading(line.text));
  const end = heading < 0 ? lines.length : heading;
  return lines.slice(0, Math.min(end, MAX_TOP_LINES));
}

/** The parts of a line between separators, such as "|", with where each starts. */
export function segments(line: string): { start: number; value: string }[] {
  const parts: { start: number; value: string }[] = [];
  let from = 0;
  const add = (end: number) => {
    const part = line.slice(from, end);
    const value = part.trim();
    if (value) {
      parts.push({ start: from + part.length - part.trimStart().length, value });
    }
  };
  for (const { index, 0: separator } of line.matchAll(
    /[|•·●▪◦]|\s[-–—/]\s|:\s|\s{2,20}/g,
  )) {
    add(index);
    from = index + separator.length;
  }
  add(line.length);
  return parts;
}
