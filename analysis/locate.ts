// Where on the page the values in an Analysis are drawn.
import type { ParsedPdf, TextRun } from "./read-pdf.ts";
import type { Location, Region } from "./types.ts";

/** The runs of text that hold each place where a value is written. */
export function occurrences({ text, runs }: ParsedPdf, value: string): TextRun[][] {
  const found: TextRun[][] = [];
  let next = 0;
  for (
    let start = text.indexOf(value);
    start >= 0;
    start = text.indexOf(value, start + value.length)
  ) {
    const end = start + value.length;
    // Leaves out part of a longer word, such as the end of an email address.
    if (/[\p{L}\p{N}@]$/u.test(text.slice(Math.max(start - 2, 0), start))) continue;
    if (/^[\p{L}\p{N}@]/u.test(text.slice(end, end + 2))) continue;
    while (next < runs.length && runs[next]!.end <= start) next++;
    const here: TextRun[] = [];
    for (let i = next; i < runs.length && runs[i]!.start < end; i++) {
      here.push(runs[i]!);
    }
    if (here.length > 0) found.push(here);
  }
  return found;
}

/** Where a value from the Extracted Text is first drawn. */
export function locate({ text, runs }: ParsedPdf, value: string): Location | undefined {
  const start = text.indexOf(value);
  const here = runs.filter(
    (run) => run.end > start && run.start < start + value.length,
  );
  return here.length > 0 ? toLocation(here) : undefined;
}

/** Runs on a later page are left out, because a location is on one page. */
export function toLocation(runs: TextRun[]) {
  const page = runs[0]!.page;
  const regions = runs.filter((run) => run.page === page);
  return { page, region: union(regions.map(({ region }) => region)) };
}

export function union(regions: Region[]): Region {
  const x = Math.min(...regions.map((region) => region.x));
  const y = Math.min(...regions.map((region) => region.y));
  const right = Math.max(...regions.map((region) => region.x + region.width));
  const bottom = Math.max(...regions.map((region) => region.y + region.height));
  return { x, y, width: right - x, height: bottom - y };
}
