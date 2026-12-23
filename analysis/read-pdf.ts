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
  pages: PdfPage[];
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
      text: rawPages.map(toText).join("\n"),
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
  const { items } = await page.getTextContent({ disableNormalization: true });
  return { viewport: page.getViewport({ scale: 1 }), items, annotations };
}

function toText({ items }: RawPage): string {
  return items
    .map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : "") : ""))
    .join("");
}

function toLinks(
  annotations: RawPage["annotations"],
  viewport: PageViewport,
): PdfLink[] {
  return annotations.flatMap(({ url, rect }) =>
    url ? [{ url, region: toRegion(rect, viewport) }] : [],
  );
}

/** Converts a rectangle in the PDF's own coordinates. */
function toRegion(rect: number[], viewport: PageViewport): Region {
  const [left = 0, bottom = 0, right = 0, top = 0] = rect;
  const corners = [
    viewport.convertToViewportPoint(left, bottom),
    viewport.convertToViewportPoint(right, top),
  ];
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

const clamp = (fraction: number) => Math.min(Math.max(fraction, 0), 1);
