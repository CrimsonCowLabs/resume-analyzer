import path from "node:path";
import {
  getDocument,
  VerbosityLevel,
  type PageViewport,
  type PDFPageProxy,
} from "pdfjs-dist/legacy/build/pdf.mjs";
// Registers PDF.js's parser, which it would otherwise look for at run time.
import "pdfjs-dist/legacy/build/pdf.worker.mjs";
import type { PageSize, Region, Rejection } from "./types.ts";

/** What the rules need to know about a PDF. */
export type ParsedPdf = {
  /** All text in the PDF's internal order, one page after another. */
  text: string;
  /** Where each part of the text is drawn, in the same order. */
  runs: TextRun[];
  pages: PdfPage[];
};

/** A piece of text drawn in one go, often a whole line. */
export type TextRun = {
  /** Where it starts and ends in the text of the PDF. */
  start: number;
  end: number;
  /** Counted from 1. */
  page: number;
  region: Region;
  fontSize: number;
  /** The same number for text in the same font. */
  font: number;
  /** Whether the PDF marks it as outside the content, like a page header. */
  isArtifact: boolean;
};

export type PdfPage = PageSize & { links: PdfLink[] };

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
    // PDF.js takes over the memory it is given, so give it a copy.
    data: new Uint8Array(bytes),
    cMapUrl: characterMaps,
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
      pages: rawPages.map(({ viewport, annotations }) => ({
        width: viewport.width,
        height: viewport.height,
        links: toLinks(annotations, viewport),
      })),
    },
  };
}

/** Like most PDF readers, allows for some stray bytes before the header. */
function looksLikePdf(bytes: Uint8Array): boolean {
  return Buffer.from(bytes.subarray(0, 1024)).includes("%PDF-");
}

type RawPage = Awaited<ReturnType<typeof readPage>>;

async function readPage(page: PDFPageProxy) {
  const annotations: { url?: string; rect: number[] }[] =
    await page.getAnnotations();
  // Text is left exactly as stored, joined letters such as "ﬁ" included.
  const { items } = await page.getTextContent({
    disableNormalization: true,
    // Adds markers between the pieces of text, and leaves those as they were.
    includeMarkedContent: true,
  });
  return { viewport: page.getViewport({ scale: 1 }), items, annotations };
}

function toText(rawPages: RawPage[]): Pick<ParsedPdf, "text" | "runs"> {
  let text = "";
  const runs: TextRun[] = [];
  // PDF.js's own names for fonts differ each time, so number them instead.
  const fonts = new Map<string, number>();
  for (const [index, { items, viewport }] of rawPages.entries()) {
    if (index > 0) text += "\n";
    const marks: (string | null)[] = [];
    for (const item of items) {
      if (!("str" in item)) {
        if (item.type === "endMarkedContent") marks.pop();
        // PDF.js gives a tag, but its types leave it out.
        else marks.push((item as { tag?: string | null }).tag ?? null);
        continue;
      }
      if (item.str.trim() !== "") {
        const font = fonts.get(item.fontName) ?? fonts.size;
        fonts.set(item.fontName, font);
        runs.push({
          start: text.length,
          end: text.length + item.str.length,
          page: index + 1,
          region: toRegion(textCorners(item), viewport),
          fontSize: item.height,
          font,
          isArtifact: marks.includes("Artifact"),
        });
      }
      text += item.str + (item.hasEOL ? "\n" : "");
    }
  }
  return { text, runs };
}

type Point = [x: number, y: number];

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

function toLinks(
  annotations: RawPage["annotations"],
  viewport: PageViewport,
): PdfLink[] {
  return annotations.flatMap(({ url, rect }) => {
    const [left = 0, bottom = 0, right = 0, top = 0] = rect;
    const corners: Point[] = [
      [left, bottom],
      [right, top],
    ];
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
