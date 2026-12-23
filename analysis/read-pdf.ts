import path from "node:path";
import {
  AnnotationMode,
  getDocument,
  VerbosityLevel,
  type PageViewport,
  type PDFPageProxy,
} from "pdfjs-dist/legacy/build/pdf.mjs";
// Registers PDF.js's parser, which it would otherwise look for at run time.
import "pdfjs-dist/legacy/build/pdf.worker.mjs";
import {
  readDrawing,
  shrinkPaths,
  type Box,
  type Drawing,
  type DrawnGlyph,
  type HiddenReason,
  type PdfJsFont,
} from "./read-drawing.ts";
import type { PageSize, Region, Rejection } from "./types.ts";

/** What the rules need to know about a PDF. */
export type ParsedPdf = {
  /** All text in the PDF's internal order, one page after another. */
  text: string;
  /** Where each part of the text is drawn, in the same order. */
  runs: TextRun[];
  /** The fonts that the runs give the numbers of. */
  fonts: PdfFont[];
  /** The parts of the text that nobody can see, in the same order. */
  hidden: HiddenText[];
  pages: PdfPage[];
};

/** Part of the text, and where it is drawn. */
export type PlacedText = {
  /** Where it starts and ends in the text of the PDF. */
  start: number;
  end: number;
  /** Counted from 1. */
  page: number;
  region: Region;
};

/** A piece of text drawn in one go, often a whole line. */
export type TextRun = PlacedText & {
  fontSize: number;
  /** The same number for text in the same font: its place in `fonts`. */
  font: number;
  /** Whether the PDF marks it as outside the content, like a page header. */
  isArtifact: boolean;
  /** Whether it runs level across the page as displayed, and isn't upside down. */
  isLevel: boolean;
};

export type PdfFont = {
  /** As the PDF gives it, or empty. Untrusted. */
  name: string;
  /**
   * Whether the text in it is nothing but codes. They stand for letters only if
   * the program that made the PDF happened to number the letters like Unicode.
   */
  showsCodes: boolean;
};

export type HiddenText = PlacedText & { reason: HiddenReason };

export type PdfPage = PageSize & { links: PdfLink[]; images: PdfImage[] };

export type PdfImage = {
  /** The part of it that shows. */
  region: Region;
  /** How finely it can show detail, where it is coarsest. */
  pixelsPerPoint: number;
};

export type PdfLink = { url: string; region: Region };

type ReadResult =
  { ok: true; parsed: ParsedPdf } | { ok: false; rejection: Rejection };

const reject = (rejection: Rejection): ReadResult => ({ ok: false, rejection });

// Needed to read text in some East Asian fonts. The path is relative to where
// the app runs, because bundling would break one relative to this file.
const characterMaps = path.join(
  process.cwd(),
  "node_modules/pdfjs-dist/cmaps/",
);

export async function readPdf(
  bytes: Uint8Array,
  maxPages: number,
): Promise<ReadResult> {
  if (!looksLikePdf(bytes)) return reject("not-a-pdf");

  const loading = getDocument({
    data: withoutImageData(bytes),
    cMapUrl: characterMaps,
    // Adds the names of fonts and the codes of letters.
    fontExtraProperties: true,
    // Its warnings can quote the PDF, and logs must hold no resume content.
    verbosity: VerbosityLevel.ERRORS,
  });
  let rawPages: RawPage[];
  try {
    const pdf = await loading.promise;
    if (pdf.numPages > maxPages) return reject("too-many-pages");

    rawPages = [];
    for (let number = 1; number <= pdf.numPages; number++) {
      rawPages.push(await readPage(await pdf.getPage(number)));
    }
  } catch (error) {
    // Only PDF.js runs in here, so that a bug of ours isn't blamed on the PDF.
    const needsPassword =
      error instanceof Error && error.name === "PasswordException";
    return reject(needsPassword ? "password-protected" : "damaged");
  } finally {
    await loading.destroy();
  }

  return {
    ok: true,
    parsed: {
      ...toText(rawPages),
      pages: rawPages.map(({ viewport, annotations, drawing }) => ({
        width: viewport.width,
        height: viewport.height,
        links: toLinks(annotations, viewport),
        images: drawing.images.map(({ box, pixelsPerPoint }) => ({
          region: toRegion(boxCorners(box), viewport),
          pixelsPerPoint,
        })),
      })),
    },
  };
}

/** Like most PDF readers, allows for some stray bytes before the header. */
function looksLikePdf(bytes: Uint8Array): boolean {
  return Buffer.from(bytes.subarray(0, 1024)).includes("%PDF-");
}

const IMAGE_DETAIL = Buffer.from("/BitsPerComponent");

/**
 * Copies a PDF, and spoils its images. PDF.js takes over the memory it is given,
 * so it needs a copy anyway. It would unpack every image just to say where it is,
 * and a scanned page can take hundreds of megabytes. An image without its number
 * of bits fails before that, and still has a place. Text doesn't depend on it.
 */
function withoutImageData(bytes: Uint8Array): Uint8Array {
  const copy = new Uint8Array(bytes);
  const view = Buffer.from(copy.buffer);
  for (
    let at = view.indexOf(IMAGE_DETAIL);
    at >= 0;
    at = view.indexOf(IMAGE_DETAIL, at + 1)
  ) {
    const end = at + IMAGE_DETAIL.length;
    // Without a number it is something else, such as a word on the page.
    if (/^\s{1,9}\d/.test(view.toString("latin1", end, end + 10))) {
      view.write("X", end - 1);
    }
  }
  return copy;
}

type RawPage = Awaited<ReturnType<typeof readPage>>;

async function readPage(page: PDFPageProxy) {
  const annotations: { url?: string; rect: number[] }[] =
    await page.getAnnotations();
  // Text is left exactly as stored, joined letters such as "ﬁ" included.
  const { items, styles } = await page.getTextContent({
    disableNormalization: true,
    // Adds markers between the pieces of text, and leaves those as they were.
    includeMarkedContent: true,
  });
  const drawing = await readPageDrawing(page);
  // Lets go of what only drawing the page would need.
  page.cleanup();
  return {
    viewport: page.getViewport({ scale: 1 }),
    items,
    styles,
    annotations,
    drawing,
  };
}

/**
 * PDF.js keeps every shape on a page until it has them all, which for detailed
 * artwork is more memory than an analysis gets. This makes them smaller as they
 * arrive. It relies on a private method of PDF.js, and does nothing without it.
 */
function shrinkPathsOf(page: PDFPageProxy) {
  type Chunk = { fnArray: number[]; argsArray: unknown[] };
  const inner = page as unknown as {
    _renderPageChunk?: (chunk: Chunk, ...others: unknown[]) => void;
  };
  const add = inner._renderPageChunk;
  if (typeof add !== "function") return;
  inner._renderPageChunk = (chunk, ...others) => {
    shrinkPaths(chunk);
    add.call(page, chunk, ...others);
  };
}

async function readPageDrawing(page: PDFPageProxy): Promise<Drawing> {
  try {
    shrinkPathsOf(page);
    return readDrawing(
      // Text items leave out what annotations show, so this does too.
      await page.getOperatorList({ annotationMode: AnnotationMode.DISABLE }),
      page.view,
      (name) =>
        page.commonObjs.has(name)
          ? (page.commonObjs.get(name) as PdfJsFont | null) ?? undefined
          : undefined,
    );
  } catch {
    // Its text is known by now, so the PDF isn't too damaged to analyse.
    return { glyphs: [], images: [], fonts: new Map() };
  }
}

function toText(
  rawPages: RawPage[],
): Pick<ParsedPdf, "text" | "runs" | "fonts" | "hidden"> {
  let text = "";
  const runs: TextRun[] = [];
  const hidden: HiddenText[] = [];
  // PDF.js's own names for fonts differ each time, so number them instead.
  const numbers = new Map<string, number>();
  const fonts: PdfFont[] = [];
  for (const [index, { items, styles, viewport, drawing }] of rawPages.entries()) {
    if (index > 0) text += "\n";
    const findGlyphs = glyphFinder(drawing.glyphs);
    const marks: (string | null)[] = [];
    for (const item of items) {
      if (!("str" in item)) {
        if (item.type === "endMarkedContent") marks.pop();
        // PDF.js gives a tag, but its types leave it out.
        else marks.push((item as { tag?: string | null }).tag ?? null);
        continue;
      }
      if (item.str.trim() !== "") {
        const drawn = drawing.fonts.get(item.fontName);
        let font = numbers.get(item.fontName);
        if (font === undefined) {
          font = fonts.length;
          numbers.set(item.fontName, font);
          fonts.push({ name: drawn?.name ?? "", showsCodes: drawn?.showsCodes ?? false });
        } else if (drawn && !drawn.showsCodes) {
          fonts[font]!.showsCodes = false;
        }
        for (const { start, end, box, reason } of hiddenParts(
          item.str,
          findGlyphs(item),
        )) {
          hidden.push({
            start: text.length + start,
            end: text.length + end,
            page: index + 1,
            region: toRegion(boxCorners(box), viewport),
            reason,
          });
        }
        runs.push({
          start: text.length,
          end: text.length + item.str.length,
          page: index + 1,
          region: toRegion(textCorners(item), viewport),
          fontSize: item.height,
          font,
          isArtifact: marks.includes("Artifact"),
          isLevel:
            !styles[item.fontName]?.vertical && isLevel(item.transform, viewport),
        });
      }
      text += item.str + (item.hasEOL ? "\n" : "");
    }
  }
  return { text, runs, fonts, hidden };
}

const withoutSpaces = (text: string) => text.replace(/\s+/g, "");

/** How many letters to look through for the one that a piece of text starts with. */
const MAX_SKIPPED = 2000;

/**
 * Finds the letters that make up each piece of text. Both are in the order they
 * are drawn, so it only has to skip letters that aren't in the text.
 */
function glyphFinder(glyphs: DrawnGlyph[]) {
  let next = 0;
  return ({ str, transform, height }: { str: string; transform: number[]; height: number }) => {
    const [, , , , x = 0, y = 0] = transform;
    const near = 0.5 + 0.1 * height;
    let from = next;
    const last = Math.min(next + MAX_SKIPPED, glyphs.length);
    while (
      from < last &&
      !(Math.abs(glyphs[from]!.x - x) < near && Math.abs(glyphs[from]!.y - y) < near)
    ) {
      from++;
    }
    if (from >= last) return [];

    let left = withoutSpaces(str).length;
    let to = from;
    while (left > 0 && to < glyphs.length) {
      left -= withoutSpaces(glyphs[to]!.text).length;
      to++;
    }
    next = to;
    return glyphs.slice(from, to);
  };
}

type HiddenPart = { start: number; end: number; box: Box; reason: HiddenReason };

/** The parts of a piece of text that nobody can see. */
function hiddenParts(text: string, glyphs: DrawnGlyph[]): HiddenPart[] {
  if (!glyphs.some((glyph) => glyph.hidden)) return [];
  if (glyphs.map((glyph) => withoutSpaces(glyph.text)).join("") !== withoutSpaces(text)) {
    // The order differs, as it does for text that runs from right to left. Then
    // it is only clear which part is hidden when all of it is.
    const reason = glyphs[0]?.hidden;
    return reason && glyphs.every((glyph) => glyph.hidden === reason)
      ? [{ start: 0, end: text.length, box: around(glyphs), reason }]
      : [];
  }

  const parts: (HiddenPart & { glyphs: DrawnGlyph[] })[] = [];
  let at = 0;
  let previous: HiddenReason | undefined;
  for (const glyph of glyphs) {
    let start = at;
    for (let left = withoutSpaces(glyph.text).length; left > 0; at++) {
      if (/\s/.test(text[at] ?? "x")) {
        if (start === at) start++;
      } else left--;
    }
    if (glyph.hidden) {
      const part = parts.at(-1);
      if (part && previous === glyph.hidden) {
        part.end = at;
        part.glyphs.push(glyph);
      } else {
        parts.push({
          start,
          end: at,
          box: glyph.box,
          reason: glyph.hidden,
          glyphs: [glyph],
        });
      }
    }
    previous = glyph.hidden;
  }
  return parts.map(({ start, end, reason, glyphs }) => ({
    start,
    end,
    reason,
    box: around(glyphs),
  }));
}

function around(glyphs: DrawnGlyph[]): Box {
  const box: Box = [...glyphs[0]!.box];
  for (const { box: [left, bottom, right, top] } of glyphs) {
    box[0] = Math.min(box[0], left);
    box[1] = Math.min(box[1], bottom);
    box[2] = Math.max(box[2], right);
    box[3] = Math.max(box[3], top);
  }
  return box;
}

type Point = [x: number, y: number];

const boxCorners = ([left, bottom, right, top]: Box): Point[] => [
  [left, bottom],
  [right, top],
];

/** The corners of a box around some text, which may be at an angle. */
function textCorners({
  transform,
  width,
  height,
}: {
  transform: number[];
  width: number;
  height: number;
}): Point[] {
  const [a = 0, b = 0, c = 0, d = 0, x = 0, y = 0] = transform;
  const along = Math.hypot(a, b) || 1;
  const up = Math.hypot(c, d) || 1;
  // Letters such as "g" reach about a fifth of their size below the line.
  return [0, width].flatMap((right) =>
    [-0.2 * height, 0.8 * height].map((rise): Point => [
      x + (a / along) * right + (c / up) * rise,
      y + (b / along) * right + (d / up) * rise,
    ]),
  );
}

/** Allows for a page that was scanned a little askew. */
const MOST_SLANT = 0.05;

function isLevel([a = 0, b = 0]: number[], { transform }: PageViewport): boolean {
  const [right = 0, rightDown = 0, up = 0, upDown = 0] = transform as number[];
  const across = a * right + b * up;
  const down = a * rightDown + b * upDown;
  return across > 0 && Math.abs(down) <= MOST_SLANT * across;
}

function toLinks(
  annotations: RawPage["annotations"],
  viewport: PageViewport,
): PdfLink[] {
  return annotations.flatMap(({ url, rect }) => {
    const [left = 0, bottom = 0, right = 0, top = 0] = rect;
    const corners = boxCorners([left, bottom, right, top]);
    return url ? [{ url, region: toRegion(corners, viewport) }] : [];
  });
}

/** The smallest region that holds some points in the PDF's own coordinates. */
function toRegion(points: Point[], viewport: PageViewport): Region {
  const corners = points.map(([x, y]) => viewport.convertToViewportPoint(x, y));
  const across = corners.map(([x]) => clamp(x / viewport.width));
  const down = corners.map(([, y]) => clamp(y / viewport.height));
  const x = Math.min(...across);
  const y = Math.min(...down);
  return {
    x,
    y,
    width: Math.max(...across) - x,
    height: Math.max(...down) - y,
  };
}

/** Also turns what a broken PDF can give, which isn't a number, into 0. */
const clamp = (fraction: number) => Math.min(Math.max(fraction || 0, 0), 1);
