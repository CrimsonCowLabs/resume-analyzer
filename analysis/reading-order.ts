// The Finding about text whose internal order isn't how the page is read.
//
// Visual order is how a person reads the page: from top to bottom, and columns of
// their own one after another. Rows of a table are read across, and so is a line
// with dates at its far end. Everything here works on copies, so it never changes
// the Extracted Text.
//
// Columns are reported even when their internal order is right, because many
// parsers go by position instead and read straight across. Only then does the
// person know that parsers may disagree.
import { readHeading } from "./headings.ts";
import { union } from "./locate.ts";
import type { ParsedPdf, TextRun } from "./read-pdf.ts";
import type { Finding, Region } from "./types.ts";
import { EXPLAIN_SIGN, list, quote } from "./wording.ts";

/**
 * How little text can be out of place without a warning: a page header, a date or
 * a short sidebar. A page with little text on it needs less.
 */
const MIN_LETTERS = 30;
const MIN_LINES = 3;
const MIN_LETTERS_OF_LITTLE = 20;
const MIN_LINES_OF_LITTLE = 2;
const SHARE_OF_LITTLE = 0.3;

/** Text on one line, drawn without a gap or a jump, or a whole list in columns. */
type Piece = {
  /** Its place in the internal order, among the pieces of its page. */
  index: number;
  /** Of a list, only its first item. */
  text: string;
  /** How many letters and digits it has. */
  letters: number;
  region: Region;
  /** Its first and last line on the page, counted from the top. */
  row: number;
  lastRow: number;
};

type Order =
  /** Columns that are stored one after another, as people read them. */
  | "columns"
  /** Columns that are stored line by line across the page. */
  | "across"
  /** Rows that are stored as columns, such as jobs and then all their dates. */
  | "rows-apart"
  | "scrambled";

type PageProblem = { page: number; order: Order; evidence: string; region: Region };

export function readingOrder(pdf: ParsedPdf): Finding[] {
  const problems = piecesOfPages(pdf).flatMap((pieces, index) => {
    const problem = pieces.length > 1 ? checkPage(pieces, index + 1) : undefined;
    return problem ? [problem] : [];
  });
  // Text that is already mixed up matters more than text that could be.
  const first = problems.find(({ order }) => order !== "columns") ?? problems[0];
  if (!first) return [];

  const others = problems.filter((problem) => problem !== first).map(({ page }) => page);
  return [
    {
      type: "reading-order",
      severity: "warning",
      ...wording[first.order],
      evidence: [
        first.evidence,
        ...(others.length === 1 ? [`Page ${others[0]} is affected too.`] : []),
        ...(others.length > 1 ? [`Pages ${list(others.map(String))} are affected too.`] : []),
        ...(first.evidence.includes("□") ? [EXPLAIN_SIGN] : []),
      ].join(" "),
      location: { page: first.page, region: first.region },
    },
  ];
}

const wording: Record<Order, Pick<Finding, "title" | "likelyCause" | "fix">> = {
  columns: {
    title: "Columns may be mixed together by some parsers",
    likelyCause:
      "The page has columns. The PDF stores them one column after the other, which is the right order, but some parsers go by where text is on the page and read straight across.",
    fix: "To be safe with every parser, put everything in one column. If you keep the columns, check the text that an employer’s form fills in from your resume.",
  },
  across: {
    title: "Columns are mixed together",
    likelyCause:
      "The page has columns, but the PDF stores the text line by line across all of them. This often comes from columns made with tabs, spaces or a table.",
    fix: "Put everything in one column. If you want to keep the columns, make them with the column setting of your word processor and not with tabs, spaces or a table, then export the PDF again and check it here.",
  },
  "rows-apart": {
    title: "Text that belongs side by side is read apart",
    likelyCause:
      "The page has text side by side, such as a table, but the PDF stores all of one side before the other. A parser may then not know what belongs together, such as a job and its dates.",
    fix: "Put what belongs together on one line or directly below each other, without a table or separate text boxes, then export the PDF again.",
  },
  scrambled: {
    title: "Text is stored in a different order than it is shown",
    likelyCause:
      "The PDF stores text in the order it was drawn, which here isn’t the order on the page. This often comes from text boxes, or from moving things around in a design program.",
    fix: "Put the text in one column in the order you want it read, without text boxes, then export the PDF again. If you use a design program, look for a setting for the reading or layer order.",
  },
};

// ---- Pieces of text ----

const LETTER = /[\p{L}\p{N}]/gu;

/** A wider gap, as a share of the size of the text, isn't only a space. */
const WIDEST_SPACE = 0.7;

/** How much lines can be uneven, as a share of the size of the text. */
const UNEVEN = 0.4;
/** The same as a share of the page, which limits how many lines a page can have. */
const LEAST_UNEVEN = 0.002;

/** How much of the page, at the top and the bottom, can hold a header or footer. */
const HEADER_SHARE = 0.05;
const FOOTER_SHARE = 0.07;

const isInMargin = ({ region: { y, height } }: TextRun) =>
  y + height <= HEADER_SHARE || y >= 1 - FOOTER_SHARE;

/** The text of each page that people can see and that is part of the content. */
function piecesOfPages({ text, runs, hidden, pages }: ParsedPdf): Piece[][] {
  const byPage = pages.map(() => [] as TextRun[]);
  let next = 0;
  for (const run of runs) {
    while (next < hidden.length && hidden[next]!.end <= run.start) next++;
    let unseen = 0;
    for (let i = next; i < hidden.length && hidden[i]!.start < run.end; i++) {
      unseen += hidden[i]!.end - hidden[i]!.start;
    }
    // Text at an angle is decoration, and has no place among the lines.
    if (run.isLevel && unseen * 2 < run.end - run.start) byPage[run.page - 1]?.push(run);
  }
  return byPage.map((all, index) => {
    // Some programs mark a whole page like this, which then says nothing.
    const content = all.filter((run) => !run.isArtifact && !isInMargin(run));
    return toPieces(text, content.length > 0 ? content : all, pages[index]!);
  });
}

function toPieces(
  text: string,
  runs: TextRun[],
  { width, height }: { width: number; height: number },
): Piece[] {
  const drawn = runs
    .map(({ start, end, region }) => ({
      text: text.slice(start, end),
      region,
      size: region.height * height,
      baseline: (region.y + 0.8 * region.height) * height,
      row: 0,
    }))
    // Bullets and lines are often drawn on their own, and say nothing.
    .filter((run) => run.text.search(LETTER) >= 0);

  let row = -1;
  let anchor = { baseline: -Infinity, size: 0 };
  for (const run of [...drawn].sort((a, b) => a.baseline - b.baseline)) {
    const uneven = Math.max(
      UNEVEN * Math.max(anchor.size, run.size),
      LEAST_UNEVEN * height,
    );
    if (run.baseline - anchor.baseline > uneven) {
      row++;
      anchor = run;
    }
    run.row = row;
  }

  const pieces: (Piece & { texts: string[] })[] = [];
  for (const { text, region, size, row } of drawn) {
    const letters = text.match(LETTER)!.length;
    const last = pieces.at(-1);
    if (last?.row === row) {
      const gap = Math.max(
        region.x - (last.region.x + last.region.width),
        last.region.x - (region.x + region.width),
      );
      if (gap * width <= WIDEST_SPACE * size) {
        last.texts.push(text);
        last.letters += letters;
        last.region = union([last.region, region]);
        continue;
      }
    }
    pieces.push({ index: 0, text: "", texts: [text], letters, region, row, lastRow: row });
  }
  return renumber(
    joinLists(pieces.map(({ texts, ...piece }) => ({ ...piece, text: texts.join(" ") }))),
  );
}

const renumber = (pieces: Piece[]) => pieces.map((piece, index) => ({ ...piece, index }));

// ---- Lists in columns ----

const LONGEST_LIST_ITEM = 40;
const MOST_WORDS_IN_LIST = 3.5;
const MIN_LIST_ITEMS = 4;

/** Limits how long a hostile page can keep us looking. */
const MAX_LISTS = 50;

const YEAR = /(?<!\d)(?:19|20)\d\d(?!\d)/;

const isAnyHeading = (text: string) => readHeading(text) !== undefined;

/**
 * Makes one piece of each short list in columns, such as skills or ways to get in
 * touch. Whether it is read down or across changes nothing.
 */
function joinLists(pieces: Piece[]): Piece[] {
  const joined: Piece[] = [];
  let lists = 0;
  for (let start = 0; start < pieces.length; ) {
    let end = start;
    while (end < pieces.length && isListItem(pieces[end]!)) end++;
    // A title can come before the list, and be as short as what is in it.
    for (let skipped = 0; skipped < 3 && end - start >= MIN_LIST_ITEMS; skipped++) {
      if (lists >= MAX_LISTS) break;
      lists++;
      const items = pieces.slice(start, end);
      if (isListInColumns(items, pieces)) {
        joined.push({
          ...items[0]!,
          letters: items.reduce((sum, { letters }) => sum + letters, 0),
          region: unionOf(items),
          row: least(items, ({ row }) => row),
          lastRow: most(items, ({ row }) => row),
        });
        start = end;
        break;
      }
      joined.push(pieces[start++]!);
      // Only a title is alone on its line.
      if (items[1]!.row === items[0]!.row) break;
    }
    while (start < end) joined.push(pieces[start++]!);
    if (start < pieces.length) joined.push(pieces[start++]!);
  }
  return joined;
}

const isListItem = ({ text }: Piece) =>
  text.length <= LONGEST_LIST_ITEM && !YEAR.test(text) && !isAnyHeading(text);

function isListInColumns(items: Piece[], all: Piece[]): boolean {
  const words = items.reduce((sum, { text }) => sum + countWords(text), 0);
  if (words > MOST_WORDS_IN_LIST * items.length) return false;
  const box = unionOf(items);
  const top = least(items, ({ row }) => row);
  const bottom = most(items, ({ row }) => row);
  const inside = all.filter(
    ({ row, region }) =>
      row >= top &&
      row <= bottom &&
      region.x < box.x + box.width &&
      region.x + region.width > box.x,
  );
  if (inside.length !== items.length) return false;
  // With headings, dates or addresses of their own, they are parts side by side,
  // such as two jobs.
  const details = all.filter(
    ({ row, text }) =>
      row >= top - 1 &&
      row <= bottom + 1 &&
      (text.includes("@") || YEAR.test(text) || isAnyHeading(text)),
  );
  if (new Set(details.map(({ row }) => row)).size < details.length) return false;

  // Somewhere there must be a gap from top to bottom, with items on both sides.
  const across = [...items].sort((a, b) => a.region.x - b.region.x);
  let right = 0;
  return across.some(({ region }, i) => {
    const isGap = i >= 2 && across.length - i >= 2 && region.x - right > GUTTER / COLUMNS;
    right = Math.max(right, region.x + region.width);
    return (
      isGap &&
      least(across.slice(0, i), ({ row }) => row) <= most(across.slice(i), ({ row }) => row) &&
      least(across.slice(i), ({ row }) => row) <= most(across.slice(0, i), ({ row }) => row)
    );
  });
}

const countWords = (text: string) => text.match(/\S+/g)?.length ?? 0;

// Unlike Math.min and Math.max with "...", these take any number of pieces.
const least = <T>(items: T[], value: (item: T) => number) =>
  items.reduce((result, item) => Math.min(result, value(item)), Infinity);
const most = <T>(items: T[], value: (item: T) => number) =>
  items.reduce((result, item) => Math.max(result, value(item)), -Infinity);

function unionOf(pieces: Piece[]): Region {
  const x = least(pieces, ({ region }) => region.x);
  const y = least(pieces, ({ region }) => region.y);
  return {
    x,
    y,
    width: most(pieces, ({ region }) => region.x + region.width) - x,
    height: most(pieces, ({ region }) => region.y + region.height) - y,
  };
}

// ---- Columns ----

/** The page is divided into this many strips from left to right. */
const COLUMNS = 200;
/** How many empty strips there are at least between columns, about 6 points. */
const GUTTER = 2;

/** With less on one side, it is only a word or two beside the rest. */
const MIN_LETTERS_IN_COLUMN = 15;

/** Further ones on a page are taken as lines across it. */
const MAX_BANDS = 10;
/** How many places for a gap to look at closely. */
const MAX_CANDIDATES = 12;
/** With less of the most text that a gap could divide, it isn't the main one. */
const LEAST_TEXT_SHARE = 0.2;
/** How much of the columns another gap must reach along for them to be three. */
const LEAST_REACH = 0.7;

/** A gap between text on the left and on the right. */
type Gap = {
  /** The strip where it starts. */
  at: number;
  /** Whether each side is read on its own, unlike the cells of a table. */
  isBetweenColumns: boolean;
};

type FoundGap = { gap: Gap; top: number; bottom: number };

/** Lines with gaps that go from the first to the last. */
type Band = { top: number; bottom: number; pieces: Piece[]; gaps: Gap[] };

/** The strip after the last that a piece is in. */
const endStrip = ({ region }: Piece) =>
  Math.min(Math.ceil((region.x + region.width) * COLUMNS), COLUMNS);
const startStrip = ({ region }: Piece) =>
  Math.min(Math.floor(region.x * COLUMNS), COLUMNS - 1);

function findBands(pieces: Piece[]): Band[] {
  const bands: Band[] = [];
  const parts = [{ top: 0, bottom: most(pieces, ({ lastRow }) => lastRow) }];
  for (let part = parts.pop(); part && bands.length < MAX_BANDS; part = parts.pop()) {
    const { top, bottom } = part;
    const here = pieces.filter(({ row, lastRow }) => row >= top && lastRow <= bottom);
    let found = bestGap(here, top, bottom);
    if (!found) continue;
    found = narrow(here, found);
    const inBand = here.filter(
      ({ row, lastRow }) => row >= found.top && lastRow <= found.bottom,
    );
    bands.push({
      top: found.top,
      bottom: found.bottom,
      pieces: inBand,
      gaps: [found.gap, ...moreGaps(inBand, found.gap, found.top, found.bottom)].sort(
        (a, b) => a.at - b.at,
      ),
    });
    parts.push({ top, bottom: found.top - 1 }, { top: found.bottom + 1, bottom });
  }
  return bands.sort((a, b) => a.top - b.top);
}

/**
 * Leaves out lines at the top and bottom that aren't in all of the columns, when
 * a gap beside this one says where those are. A line with contact details above
 * three columns is often as wide as two of them.
 */
function narrow(pieces: Piece[], found: FoundGap): FoundGap {
  const { gap, top, bottom } = found;
  const inside = pieces.filter(({ row, lastRow }) => row >= top && lastRow <= bottom);
  for (const isLeft of [true, false]) {
    const side = inside.filter((piece) => endStrip(piece) <= gap.at === isLeft);
    const other = bestGap(side, top, bottom, { isBesideColumns: gap.isBetweenColumns });
    if (
      other?.gap.isBetweenColumns &&
      other.bottom - other.top < bottom - top &&
      other.bottom - other.top + 1 >= LEAST_REACH * (bottom - top + 1)
    ) {
      return narrow(pieces, { gap, top: other.top, bottom: other.bottom });
    }
  }
  return found;
}

/** The gaps on each side of another. */
function moreGaps(pieces: Piece[], gap: Gap, top: number, bottom: number): Gap[] {
  const { at } = gap;
  return [
    pieces.filter((piece) => endStrip(piece) <= at),
    pieces.filter((piece) => endStrip(piece) > at),
  ].flatMap((side) => {
    const found = bestGap(side, top, bottom, {
      mustReachAll: true,
      isBesideColumns: gap.isBetweenColumns,
    });
    return found ? [found.gap, ...moreGaps(side, found.gap, top, bottom)] : [];
  });
}

/**
 * The gap with the most text on both sides, but rather one between columns. Of
 * those, the internal order crosses the right one least: dates at the end of a
 * line are nearer to a sidebar, but are drawn with their jobs.
 */
function bestGap(
  pieces: Piece[],
  top: number,
  bottom: number,
  { mustReachAll = false, isBesideColumns = false } = {},
): FoundGap | undefined {
  const rows = bottom - top + 1;
  if (rows < MIN_LINES || pieces.length < 2 * MIN_LINES) return;

  const isTaken = new Uint8Array(rows * COLUMNS);
  const endingAt = Array.from({ length: COLUMNS + 1 }, () => [] as Piece[]);
  const letters = new Int32Array(rows);
  const firstEnd = new Int32Array(rows).fill(COLUMNS + 1);
  const lastStart = new Int32Array(rows).fill(-1);
  for (const piece of pieces) {
    const start = startStrip(piece);
    const end = endStrip(piece);
    const row = piece.row - top;
    for (let taken = row; taken <= piece.lastRow - top; taken++) {
      isTaken.fill(1, taken * COLUMNS + start, taken * COLUMNS + end);
    }
    endingAt[end]!.push(piece);
    letters[row]! += piece.letters;
    firstEnd[row] = Math.min(firstEnd[row]!, end);
    lastStart[row] = Math.max(lastStart[row]!, start);
  }

  type Candidate = { at: number; top: number; bottom: number; score: number };
  const candidates = new Map<string, Candidate>();
  const lettersBefore = new Int32Array(rows);
  for (let at = 0; at + GUTTER <= COLUMNS; at++) {
    for (const piece of endingAt[at]!) lettersBefore[piece.row - top]! += piece.letters;
    let from = 0;
    let left = { letters: 0, lines: 0 };
    let right = { letters: 0, lines: 0 };
    for (let row = 0; row <= rows; row++) {
      let isClear = row < rows;
      for (let strip = 0; isClear && strip < GUTTER; strip++) {
        isClear = isTaken[row * COLUMNS + at + strip] === 0;
      }
      if (isClear) {
        left.letters += lettersBefore[row]!;
        right.letters += letters[row]! - lettersBefore[row]!;
        if (firstEnd[row]! <= at) left.lines++;
        if (lastStart[row]! >= at + GUTTER) right.lines++;
        continue;
      }
      const score = Math.min(left.letters, right.letters);
      if (
        score >= MIN_LETTERS_IN_COLUMN &&
        Math.min(left.lines, right.lines) >= MIN_LINES &&
        (!mustReachAll || row - from === rows)
      ) {
        const key = `${from} ${row} ${left.letters}`;
        if (!candidates.has(key)) {
          candidates.set(key, { at, top: top + from, bottom: top + row - 1, score });
        }
      }
      from = row + 1;
      left = { letters: 0, lines: 0 };
      right = { letters: 0, lines: 0 };
    }
  }

  const checked = [...candidates.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_CANDIDATES)
    .map(({ at, top, bottom, score }) => {
      const inside = pieces.filter(({ row, lastRow }) => row >= top && lastRow <= bottom);
      const crossings = inside.filter(
        (piece, i) => i > 0 && endStrip(piece) <= at !== endStrip(inside[i - 1]!) <= at,
      ).length;
      // Beside other columns, one that is stored on its own is most likely another.
      const isBetweenColumns =
        areColumns(inside, at) ?? (isBesideColumns && crossings === 1);
      return {
        gap: { at, isBetweenColumns },
        top,
        bottom,
        score,
        crossings: crossings / (bottom - top + 1),
      };
    });
  const [most, ...others] = checked.filter(({ gap }) => gap.isBetweenColumns);
  if (!most) return checked[0];
  return others.reduce(
    (best, other) =>
      other.crossings < best.crossings / 2 && other.score >= LEAST_TEXT_SHARE * most.score
        ? other
        : best,
    most,
  );
}

type Line = { row: number; text: string; pieces: Piece[] };

/** Puts pieces on the same line together, from left to right. */
function linesOf(pieces: Piece[]): Line[] {
  const byRow = new Map<number, Piece[]>();
  for (const piece of pieces) {
    const line = byRow.get(piece.row);
    if (line) line.push(piece);
    else byRow.set(piece.row, [piece]);
  }
  return [...byRow]
    .sort(([a], [b]) => a - b)
    .map(([row, pieces]) => {
      const text = inLine(pieces).map(({ text }) => text).join(" ");
      return { row, text, pieces };
    });
}

const RIGHT_TO_LEFT = /[\p{Script=Arabic}\p{Script=Hebrew}]/gu;

/** The order in which a person reads what is on one line. */
function inLine(pieces: Piece[]): Piece[] {
  const text = pieces.map(({ text }) => text).join("");
  const isRightToLeft =
    2 * (text.match(RIGHT_TO_LEFT)?.length ?? 0) > (text.match(LETTER)?.length ?? 0);
  const direction = isRightToLeft ? -1 : 1;
  return [...pieces].sort((a, b) => direction * (a.region.x - b.region.x));
}

/** With this many dates or headings, one side only says what the other is about. */
const DATES_SHARE = 0.4;
const HEADINGS_SHARE = 0.6;

const MIN_WRAPPED = 2;
const MIN_UNEVEN_LINES = 6;
const LEVEL_SHARE = 0.5;

/**
 * Whether text on the left and on the right is read as columns. It is when each
 * has headings, details or sentences of its own, or when their lines aren't
 * level. In a table, and beside dates at the end of a line, one side belongs to
 * the other. Nothing comes back when it could be either.
 */
function areColumns(pieces: Piece[], at: number): boolean | undefined {
  const left = linesOf(pieces.filter((piece) => endStrip(piece) <= at));
  const right = linesOf(pieces.filter((piece) => endStrip(piece) > at));
  const [few, many] = left.length <= right.length ? [left, right] : [right, left];
  const share = (isSo: (line: Line) => boolean) => few.filter(isSo).length / few.length;
  const hasHeading = ({ pieces }: Line) => pieces.some(({ text }) => isAnyHeading(text));
  const headings = share(hasHeading);
  if (headings >= HEADINGS_SHARE) return false;
  if (headings > 0 && many.some(hasHeading)) return true;
  if (share(({ text }) => YEAR.test(text)) >= DATES_SHARE) return false;

  // Two jobs, or two people to ask, and not one with its details beside it.
  const beside = new Map(many.map(({ row, text }) => [row, text]));
  const haveBoth = (detail: RegExp) =>
    few.some(({ row, text }) => detail.test(text) && detail.test(beside.get(row) ?? ""));
  if (haveBoth(YEAR) || haveBoth(/@/)) return true;
  if (readCells(pieces, [{ at, isBetweenColumns: false }])) return false;
  if (Math.min(countWrapped(left), countWrapped(right)) >= MIN_WRAPPED) return true;
  if (few.length >= MIN_UNEVEN_LINES && share(({ row }) => beside.has(row)) < LEVEL_SHARE) {
    return true;
  }
  return undefined;
}

/** How many lines go on with the sentence of the one above. */
const countWrapped = (lines: Line[]) =>
  lines.filter(({ text }, i) => {
    const above = lines[i - 1]?.text ?? "";
    return /^\p{Ll}/u.test(text) && countWords(above) >= 4 && !/[.:;!?]\s*$/.test(above);
  }).length;

/** With more lines in each of its cells, a row is more likely several. */
const MAX_LINES_IN_CELL = 3;
/** With more rows for each line, hardly any cell has more than one line. */
const MAX_ROWS_PER_LINE = 0.7;

/** Each cell is given as the lines it is on. */
const isTableRow = (cells: Set<number>[]) =>
  cells.length === 1 || least(cells, ({ size }) => size) <= MAX_LINES_IN_CELL;

const MIN_LINES_IN_CARD = 3;

/**
 * Whether these are parts such as projects, side by side and level at the top. A
 * heading above the first ones counts as part of one of them.
 */
const isRowOfCards = (cells: Set<number>[], isFirst: boolean) =>
  cells.length > 1 &&
  cells.every((lines) => lines.size >= MIN_LINES_IN_CARD) &&
  (isFirst || new Set(cells.map((lines) => Math.min(...lines))).size === 1);

/**
 * Follows the internal order through a table whose cells can have several lines,
 * and gives each piece the first line of its row. Nothing comes back if it isn't
 * stored row by row, with each cell in one go.
 */
function readCells(
  pieces: Piece[],
  gaps: Gap[],
  isRow: (cells: Set<number>[], isFirst: boolean) => boolean = isTableRow,
): Map<Piece, number> | undefined {
  const columnOf = new Map(
    divide(pieces, gaps).flatMap((column, i) => column.map((piece) => [piece, i] as const)),
  );
  const lines = new Set(pieces.map(({ row }) => row)).size;
  for (const direction of [1, -1]) {
    const tableRows: Piece[][] = [];
    let previous = Infinity;
    for (const piece of pieces) {
      const column = direction * columnOf.get(piece)!;
      if (column < previous) tableRows.push([]);
      tableRows.at(-1)!.push(piece);
      previous = column;
    }
    const isTable = tableRows.every((tableRow, i) => {
      const above = tableRows[i - 1];
      if (above && most(above, ({ row }) => row) >= least(tableRow, ({ row }) => row)) {
        return false;
      }
      const cells = new Map<number, Set<number>>();
      for (const piece of tableRow) {
        const column = columnOf.get(piece)!;
        cells.set(column, (cells.get(column) ?? new Set()).add(piece.row));
      }
      return isRow([...cells.values()], i === 0);
    });
    if (isTable && tableRows.length > 1 && tableRows.length <= MAX_ROWS_PER_LINE * lines) {
      return new Map(
        tableRows.flatMap((tableRow) => {
          const top = least(tableRow, ({ row }) => row);
          return tableRow.map((piece) => [piece, top] as const);
        }),
      );
    }
  }
}

// ---- Comparing orders ----

function checkPage(pieces: Piece[], page: number): PageProblem | undefined {
  const bands = findBands(pieces);
  const columnBands = bands.filter(({ gaps }) => gaps.some((gap) => gap.isBetweenColumns));
  const across = displaced(pieces, acrossOrder);
  const cells = new Map<Piece, number>();
  const downColumns: Band[] = [];
  for (const band of bands) {
    const isColumns = columnBands.includes(band);
    const read = isColumns
      ? readCells(band.pieces, band.gaps.filter((gap) => gap.isBetweenColumns), isRowOfCards)
      : readCells(band.pieces, band.gaps);
    for (const [piece, top] of read ?? []) cells.set(piece, top);
    if (isColumns && !read) downColumns.push(band);
  }
  const visual = leastDisplaced(
    pieces,
    downColumns,
    (gap) => gap.isBetweenColumns,
    (piece) => cells.get(piece) ?? piece.row,
  );

  if (!isMeaningful(visual.pieces, pieces)) {
    // Text that is in the right order both ways can't be mixed up.
    const [band] = columnBands;
    if (!band || !isMeaningful(across, pieces)) return;
    const evidence = showColumns(page, columnBands);
    return evidence && { page, order: "columns", ...evidence };
  }

  if (columnBands.length > 0) {
    if (!isMeaningful(across, pieces)) {
      const evidence = showAcross(page, columnBands);
      if (evidence) return { page, order: "across", ...evidence };
    }
  } else if (
    bands.length > 0 &&
    !isMeaningful(leastDisplaced(pieces, bands, () => true).pieces, pieces)
  ) {
    const evidence = showRowsApart(page, pieces, bands);
    if (evidence) return { page, order: "rows-apart", ...evidence };
  }
  const evidence = showScrambled(page, pieces, visual);
  return evidence && { page, order: "scrambled", ...evidence };
}

/** Gives each piece a number that is higher the later it is read. */
type Reading = (piece: Piece) => number;

/** What is on the same line is equal, so that its order there doesn't count. */
const acrossOrder: Reading = ({ row }) => row;

/**
 * Reads columns down, and the rest across. Lines above and below that aren't
 * beside another column can be part of one or not, so it takes what fits best.
 */
function leastDisplaced(
  pieces: Piece[],
  bands: Band[],
  use: (gap: Gap) => boolean,
  elsewhere: Reading = acrossOrder,
): { pieces: Piece[]; reading: Reading } {
  const rows = most(pieces, ({ row }) => row) + 1;
  const divided = bands.map((band) => {
    const gaps = band.gaps.filter(use);
    const columns = divide(band.pieces, gaps);
    // Either column can come first, as in a page with a sidebar.
    const order = columns
      .map((column, number) => ({ number, at: column[column.length >> 1]?.index ?? 0 }))
      .sort((a, b) => a.at - b.at)
      .map(({ number }) => number);
    return {
      band,
      place: new Map(
        order.flatMap((number, place) =>
          columns[number]!.map((piece) => [piece, place] as const),
        ),
      ),
      sharedTop: most(columns, (column) => least(column, ({ row }) => row)),
      sharedBottom: least(columns, (column) => most(column, ({ row }) => row)),
      count: columns.length,
    };
  });

  let best: { pieces: Piece[]; reading: Reading } | undefined;
  for (const isTopShared of bands.length > 0 ? [false, true] : [false]) {
    for (const isBottomShared of bands.length > 0 ? [false, true] : [false]) {
      const readings = new Map<Piece, number>();
      for (const { band, place, sharedTop, sharedBottom, count } of divided) {
        const top = isTopShared ? sharedTop : band.top;
        const bottom = isBottomShared ? sharedBottom : band.bottom;
        for (const [piece, column] of place) {
          if (piece.row < top || piece.row > bottom) continue;
          readings.set(piece, top + (column + piece.row / rows) / count);
        }
      }
      const reading: Reading = (piece) => readings.get(piece) ?? elsewhere(piece);
      const moved = displaced(pieces, reading);
      if (!best || countLetters(moved) < countLetters(best.pieces)) {
        best = { pieces: moved, reading };
      }
    }
  }
  return best!;
}

/** Puts pieces in the columns that gaps make, from left to right. */
function divide(pieces: Piece[], gaps: Gap[]): Piece[][] {
  const columns = Array.from({ length: gaps.length + 1 }, () => [] as Piece[]);
  for (const piece of pieces) {
    const end = endStrip(piece);
    columns[gaps.filter(({ at }) => at < end).length]!.push(piece);
  }
  return columns.filter((column) => column.length > 0);
}

const countLetters = (pieces: Piece[]) =>
  pieces.reduce((sum, { letters }) => sum + letters, 0);

function isMeaningful(moved: Piece[], all: Piece[]): boolean {
  const letters = countLetters(moved);
  const lines = new Set(moved.map(({ row }) => row)).size;
  return (
    (letters >= MIN_LETTERS && lines >= MIN_LINES) ||
    (letters >= MIN_LETTERS_OF_LITTLE &&
      lines >= MIN_LINES_OF_LITTLE &&
      letters >= SHARE_OF_LITTLE * countLetters(all))
  );
}

/**
 * The pieces with the fewest letters that would have to move for the internal
 * order to be the reading: all except the heaviest sequence that is in order.
 */
function displaced(pieces: Piece[], reading: Reading): Piece[] {
  const values = pieces.map(reading);
  const ranks = new Map(
    [...new Set(values)].sort((a, b) => a - b).map((value, i) => [value, i + 1]),
  );
  // A Fenwick tree with the heaviest sequence that ends at or before each rank.
  const heaviest = new Int32Array(ranks.size + 1).fill(-1);
  const weights = new Int32Array(pieces.length);
  const before = new Int32Array(pieces.length);
  let last = -1;
  for (const [i, { letters }] of pieces.entries()) {
    const rank = ranks.get(values[i]!)!;
    let previous = -1;
    for (let at = rank; at > 0; at -= at & -at) {
      const other = heaviest[at]!;
      if (other >= 0 && (previous < 0 || weights[other]! > weights[previous]!)) {
        previous = other;
      }
    }
    before[i] = previous;
    weights[i] = letters + (previous < 0 ? 0 : weights[previous]!);
    if (last < 0 || weights[i]! > weights[last]!) last = i;
    for (let at = rank; at <= ranks.size; at += at & -at) {
      const other = heaviest[at]!;
      if (other < 0 || weights[i]! > weights[other]!) heaviest[at] = i;
    }
  }
  const inOrder = new Set<number>();
  for (let i = last; i >= 0; i = before[i]!) inOrder.add(i);
  return pieces.filter((_, i) => !inOrder.has(i));
}

// ---- Evidence ----

type Evidence = Pick<PageProblem, "evidence" | "region">;

const LONGEST_QUOTE = 60;
const show = (text: string) => quote(text, LONGEST_QUOTE);

const MIN_LETTERS_TO_SHOW = 3;
const isTelling = (pieces: Piece[]) => countLetters(pieces) >= MIN_LETTERS_TO_SHOW;

/** Leaves out lines at the top that have nothing beside them, such as the name. */
function shared({ pieces, gaps }: Band): Piece[] {
  const top = most(divide(pieces, gaps), (column) => least(column, ({ region }) => region.y));
  return pieces.filter(({ region }) => region.y + region.height > top);
}

const bandRegion = (band: Band) => unionOf(shared(band));

/** Pairs of lines that follow each other in a column, with what is beside them. */
function linePairs(band: Band) {
  const pairs = allLinePairs(band);
  // It is clearest when both lines have something beside them.
  const isClear = ({ line, next, across }: (typeof pairs)[number]) =>
    across.length === 2 &&
    line.pieces.length < across[0]!.pieces.length &&
    next.pieces.length < across[1]!.pieces.length;
  return [...pairs.filter(isClear), ...pairs.filter((pair) => !isClear(pair))];
}

function allLinePairs(band: Band) {
  const pieces = shared(band);
  const lines = linesOf(pieces);
  const position = new Map(lines.map(({ row }, i) => [row, i]));
  const columns = divide(pieces, band.gaps.filter((gap) => gap.isBetweenColumns));
  return columns.flatMap((column) => {
    const down = linesOf(column);
    return down.flatMap((line, i) => {
      const next = down[i + 1];
      if (!next || !isTelling(line.pieces) || !isTelling(next.pieces)) return [];
      const between = { from: position.get(line.row)!, to: position.get(next.row)! + 1 };
      // Far apart, the two would say little about each other.
      if (between.to - between.from > 4) return [];
      const lastIndex = most(line.pieces, ({ index }) => index);
      const nextIndex = least(next.pieces, ({ index }) => index);
      return [
        { line, next, lastIndex, nextIndex, across: lines.slice(between.from, between.to) },
      ];
    });
  });
}

function showColumns(page: number, bands: Band[]): Evidence | undefined {
  for (const band of bands) {
    for (const { line, next, lastIndex, nextIndex, across } of linePairs(band)) {
      const others = across.reduce((sum, { pieces }) => sum + pieces.length, 0);
      if (nextIndex !== lastIndex + 1 || others <= line.pieces.length + next.pieces.length) {
        continue;
      }
      return {
        evidence: `Page ${page} has text in columns. The Extracted Text has ${show(line.text)}, then ${show(next.text)}. Read straight across the page, it is ${across.map(({ text }) => show(text)).join(", then ")}.`,
        region: bandRegion(band),
      };
    }
  }
}

function showAcross(page: number, bands: Band[]): Evidence | undefined {
  for (const band of bands) {
    const byIndex = [...band.pieces].sort((a, b) => a.index - b.index);
    const position = new Map(byIndex.map(({ index }, i) => [index, i]));
    for (const { line, next, lastIndex, nextIndex } of linePairs(band)) {
      const between = byIndex.slice(position.get(lastIndex)! + 1, position.get(nextIndex)!);
      if (between.length === 0 || between.length > 3 || !isTelling(between)) continue;
      return {
        evidence: `Page ${page} has text in columns. One column has ${show(line.text)}, then ${show(next.text)}. The Extracted Text has ${[line, ...between, next].map(({ text }) => show(text)).join(", then ")}.`,
        region: bandRegion(band),
      };
    }
  }
}

function showRowsApart(
  page: number,
  pieces: Piece[],
  bands: Band[],
): Evidence | undefined {
  for (const band of bands) {
    for (const { pieces: cells } of linesOf(band.pieces)) {
      const [one, other] = cells;
      if (!one || !other || !isTelling([one]) || !isTelling([other])) continue;
      const next = pieces[one.index + 1];
      if (!next || next.row === one.row || !isTelling([next])) continue;
      const [first, second] = inLine([one, other]);
      const isLater = other.index > one.index;
      return {
        evidence: `On page ${page}, ${show(first!.text)} is beside ${show(second!.text)}. The Extracted Text has ${show(one.text)}, then ${show(next.text)}, and ${show(other.text)} only ${isLater ? "later" : "earlier"}.`,
        region: bandRegion(band),
      };
    }
  }
}

/** Shows the two that follow each other on the page and are furthest apart. */
function showScrambled(
  page: number,
  pieces: Piece[],
  { pieces: moved, reading }: { pieces: Piece[]; reading: Reading },
): Evidence | undefined {
  const read = pieces
    .filter((piece) => isTelling([piece]))
    .map((piece) => ({ piece, at: reading(piece) }))
    .sort((a, b) => a.at - b.at || a.piece.index - b.piece.index)
    .map(({ piece }) => piece);
  let example: [first: Piece, second: Piece] | undefined;
  let furthest = 0;
  for (const [i, piece] of read.entries()) {
    const above = read[i - 1];
    if (above && above.index - piece.index > furthest) {
      furthest = above.index - piece.index;
      example = [above, piece];
    }
  }
  if (!example) return;
  const [first, second] = example;
  return {
    evidence: `On page ${page}, ${show(first.text)} comes before ${show(second.text)}. In the Extracted Text it is the other way round: ${show(second.text)} comes first, and ${show(first.text)} later.`,
    region: unionOf([...moved, first, second]),
  };
}
