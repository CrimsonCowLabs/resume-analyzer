import { crc32, deflateSync } from "node:zlib";
import { analyse, type Analysis } from "../../analysis";

/** A PDF object: its dictionary, and what is in its stream if it has one. */
type PdfObject = { dictionary: string; stream?: string };

type RawPage = {
  /** Drawing instructions. The font /F is Helvetica. */
  content: string;
  /** Further resources, by the name that the content uses. */
  fonts?: Record<string, PdfObject[]>;
  drawings?: Record<string, PdfObject>;
  /** Written into the page's own dictionary. */
  extra?: string;
  isCompressed?: boolean;
};

/**
 * Writes a PDF from its drawing instructions, for what PDFKit can't draw. Every
 * drawing (form XObject) can use every font and drawing.
 */
export function rawPdf({ content, fonts = {}, drawings = {}, extra = "", isCompressed }: RawPage) {
  const objects: PdfObject[] = [
    { dictionary: "/Type /Catalog /Pages 2 0 R" },
    { dictionary: "/Type /Pages /Kids [3 0 R] /Count 1" },
    { dictionary: "" },
    isCompressed
      ? {
          dictionary: "/Filter /FlateDecode",
          stream: deflateSync(content).toString("latin1"),
        }
      : { dictionary: "", stream: content },
    { dictionary: "/Type /Font /Subtype /Type1 /BaseFont /Helvetica" },
    { dictionary: "" },
  ];
  const add = (object: PdfObject) => `${objects.push(object)} 0 R`;
  const fontNames = Object.entries(fonts).map(([name, [font, ...parts]]) => {
    // A font says NEXT where it needs the next of its parts.
    const dictionaries = [...parts]
      .reverse()
      .reduce((next, part) => add(fill(part, next)), "");
    return `/${name} ${add(fill(font!, dictionaries))}`;
  });
  const drawingNames = Object.entries(drawings).map(
    ([name, { dictionary, stream }]) =>
      `/${name} ${add({
        dictionary: `/Type /XObject /Subtype /Form /BBox [0 0 612 792] /Resources 6 0 R ${dictionary}`,
        stream,
      })}`,
  );
  objects[2]!.dictionary = `/Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources 6 0 R ${extra}`;
  objects[5]!.dictionary = `/Font << /F 5 0 R ${fontNames.join(" ")} >> /XObject << ${drawingNames.join(" ")} >>`;

  let file = "%PDF-1.7\n";
  const offsets = objects.map(({ dictionary, stream }, index) => {
    const offset = file.length;
    const body =
      stream === undefined
        ? `<< ${dictionary} >>`
        : `<< ${dictionary} /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
    file += `${index + 1} 0 obj\n${body}\nendobj\n`;
    return `${String(offset).padStart(10, "0")} 00000 n \n`;
  });
  const start = file.length;
  const size = objects.length + 1;
  file += `xref\n0 ${size}\n0000000000 65535 f \n${offsets.join("")}`;
  file += `trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(file, "latin1");
}

const fill = (object: PdfObject, next: string): PdfObject => ({
  ...object,
  dictionary: object.dictionary.replace("NEXT", next),
});

const hex = (value: number) => value.toString(16).padStart(4, "0");

const asHex = (text: string) =>
  Array.from({ length: text.length }, (_, i) => hex(text.charCodeAt(i))).join("");

/**
 * A font that gives letters any meaning, with the text that shows some. It looks
 * like Helvetica, so only what a machine reads is as asked.
 */
export function fontReading(text: string, name = "Helvetica") {
  const letters = [...new Set(text)];
  const code = (letter: string) => 33 + letters.indexOf(letter);
  const map = letters
    .map((letter) => `<${hex(code(letter)).slice(2)}> <${asHex(letter)}>`)
    .join("\n");
  const font: PdfObject[] = [
    {
      dictionary: `/Type /Font /Subtype /Type1 /BaseFont /${name} /ToUnicode NEXT`,
    },
    {
      dictionary: "",
      stream: `begincmap\n1 begincodespacerange\n<00> <ff>\nendcodespacerange\n${letters.length} beginbfchar\n${map}\nendbfchar\nendcmap`,
    },
  ];
  const show = (part: string) =>
    `<${[...part].map((letter) => hex(code(letter)).slice(2)).join("")}> Tj`;
  return { font, show };
}

/**
 * A font that names no letters, so a machine sees only the number of each shape.
 * `numberOf` gives those numbers.
 */
export function fontWithoutMeanings(numberOf: (letter: string) => number) {
  const font: PdfObject[] = [
    {
      dictionary:
        "/Type /Font /Subtype /Type0 /BaseFont /Nameless /Encoding /Identity-H /DescendantFonts [NEXT]",
    },
    {
      dictionary:
        "/Type /Font /Subtype /CIDFontType2 /BaseFont /Nameless /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /DW 500 /FontDescriptor NEXT",
    },
    {
      dictionary:
        "/Type /FontDescriptor /FontName /Nameless /Flags 4 /FontBBox [0 -200 1000 800] /Ascent 800 /Descent -200 /ItalicAngle 0 /CapHeight 700 /StemV 80",
    },
  ];
  const show = (text: string) =>
    `<${[...text].map((letter) => hex(numberOf(letter))).join("")}> Tj`;
  return { font, show };
}

/** Lines of text, one below another, each with instructions such as "(Jo) Tj". */
export const lines = (shown: string[], font = "F", top = 720) =>
  `BT /${font} 11 Tf 14 TL 60 ${top} Td ${shown.map((line) => `${line} T*`).join("\n")} ET`;

const escape = (text: string) => text.replace(/[\\()]/g, "\\$&");

/** A resume that has no Findings, to draw other things beside. */
export const plainResume = lines(
  [
    "Jo Sample",
    "Springfield, Illinois",
    "(555) 010-0199",
    "jo@example.com",
    "Experience",
    "Warehouse Lead, Example Goods, March 2019 to June 2023",
    "Skills",
    "Scheduling, Forklift",
  ].map((line) => `(${escape(line)}) Tj`),
);

export async function analysisOf(pdf: Uint8Array): Promise<Analysis> {
  const result = await analyse(pdf);
  if (!result.ok) throw new Error(`Rejected: ${result.rejection}`);
  return result.analysis;
}

export const analysisOfRaw = (page: RawPage) => analysisOf(rawPdf(page));

/** A grey PNG with this many pixels. */
export function png(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const check = Buffer.alloc(4);
    check.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, check]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  // 8 bits for each of red, green and blue.
  header.set([8, 2, 0, 0, 0], 8);
  const pixels = Buffer.alloc((width * 3 + 1) * height, 200);
  for (let row = 0; row < height; row++) pixels[row * (width * 3 + 1)] = 0;
  return Buffer.concat([
    Buffer.from("\x89PNG\r\n\x1a\n", "latin1"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
