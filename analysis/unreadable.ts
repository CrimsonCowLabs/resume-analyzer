// The Findings about text that a machine can't read, or reads wrongly, and about
// text that only a machine sees.
import { occurrences, toLocation, union } from "./locate.ts";
import type { HiddenText, ParsedPdf, PlacedText, TextRun } from "./read-pdf.ts";
import { lineFinder, toLines } from "./text.ts";
import type {
  Finding,
  KnownField,
  Location,
  ParsedProfile,
  Region,
} from "./types.ts";

const LETTER = /[\p{L}\p{N}]/gu;

/** Codes that stand for no letter or sign that others agree on. */
const NO_MEANING = String.raw`\p{Co}\p{Cc}\uFFFD\uFFFE\uFFFF\u{FDD0}-\u{FDEF}`;
const MEANINGLESS = new RegExp(`(?!\\s)[${NO_MEANING}]`, "gu");
const INSIDE_WORD = new RegExp(`[\\p{L}\\p{N}][${NO_MEANING}]{1,9}[\\p{L}\\p{N}]`, "gu");

const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;

/** Leaves room for what isn't listed. */
const MAX_LISTED = 5;

// ---- No readable text ----

/** Up to this many letters for each page are only a page number. */
const STRAY_LETTERS_PER_PAGE = 20;
/** The same next to a scan, which shows where the rest of the text is. */
const STRAY_LETTERS_PER_SCAN = 30;

/**
 * Whether there is nothing to analyse. Text that comes out wrong is still text,
 * and so is a line that has someone's contact details.
 */
export function noReadableText(
  pdf: ParsedPdf,
  { contact }: ParsedProfile,
): Finding[] {
  const letters = count(pdf.text, LETTER);
  const meaningless = count(pdf.text, MEANINGLESS);
  const images = largeImages(pdf);
  const isStray =
    letters + meaningless <
      (images.length > 0 ? STRAY_LETTERS_PER_SCAN : STRAY_LETTERS_PER_PAGE) *
        pdf.pages.length &&
    contact.email.status === "missing" &&
    contact.phone.status === "missing";
  if (!isStray && (letters > 0 || meaningless > MAX_ICONS)) return [];

  const [image] = images;
  const amount =
    letters + meaningless > 0
      ? "Apart from a few stray characters, there is no text in this PDF."
      : "There is no text at all in this PDF.";
  return [
    {
      type: "no-readable-text",
      severity: "critical",
      title: "No readable text",
      evidence: image
        ? `${amount} An image covers ${share(image.share)} of page ${image.page}.`
        : amount,
      likelyCause: image
        ? "The resume was scanned, photographed or saved as a picture. You can read the words in a picture, but a parser gets nothing from it."
        : "The letters were saved as shapes or pictures instead of text, or part of the PDF is damaged. A parser gets nothing from either.",
      fix: "Open the resume in the program you wrote it in, such as Word or Google Docs, and use “Save as PDF” or “Download as PDF” there. Don’t scan it, print it to an image or flatten it. If you only have a paper copy, type it out again. To check the new PDF, open it and try to select a line of text with your mouse.",
      location: image?.location ?? { page: 1 },
    },
  ];
}

// ---- Garbled text and stray characters ----

export type OddText = {
  /** Whether so much is garbled that nothing else can be said about the text. */
  isThroughout: boolean;
  findings: Finding[];
};

type Word = { start: number; end: number; text: string };

/** With fewer, most of the text is still fine. */
const MIN_GARBLED_WORDS = 3;
const GARBLED_SHARE = 0.1;
const THROUGHOUT_SHARE = 0.5;

/** More different icons than this are the letters of a text. */
const MAX_ICONS = 15;

/** Words that need more signs than ratings do, such as full, half and empty stars. */
const MAX_RATING_SIGNS = 7;

/**
 * Text in the wrong encoding, such as "Ã©" for "é" and "â€™" for an apostrophe.
 * Each needs letters or signs side by side that no language puts there.
 */
const WRONG_ENCODING =
  /Ã[\u0080-\u009F\u00A1-\u00BA\u00BC-\u00BFƒ„…†‡ˆ‰Š‹Œ˜™š›œžŸ]|Â[\u0080-\u009F\u00A1-\u00BA\u00BC-\u00BF]|â€|â\u0080|ï¬|ðŸ|(?:[ÐÑ][\u0080-\u00BFƒ„…†‡ˆ‰Š‹Œ•˜™š›œžŸ€‚]){2}/u;

/** Bullets as Word stores them, with codes from its Symbol and Wingdings fonts. */
const WORD_BULLET = /^[\uF0B7\uF0A7\uF076\uF0D8\uF0FC\uF0A8\uF06C\uF06E\uF071\uF0A1]$/;

/** Fonts whose letters are drawn as signs. Not Symbol, which has real Greek. */
const ICON_FONT =
  /wingdings|webdings|dingbats|awesome|glyphicons|fontello|icomoon|(?:^|[^a-z])icons?(?![a-z])|Icons?(?![a-z])/;
const ICON_FONT_ANY_CASE = /wingdings|webdings|dingbats|awesome|glyphicons|fontello|icomoon/i;

/** Names of icons in some icon fonts are whole words, such as "location_on". */
const LONGEST_ICON = 20;

/**
 * Finds text that comes out wrong. A few signs of their own are icons, and wrong
 * letters in or as words are garbled text. Nothing is reported as both.
 */
export function oddText(pdf: ParsedPdf): OddText {
  const words = [...pdf.text.matchAll(/\S+/gu)].map(({ index, 0: text }) => ({
    start: index,
    end: index + text.length,
    text,
  }));
  const runOf = runFinder(pdf.runs);
  const codedFonts = fontsWithoutLetters(pdf);
  const icons: Word[] = [];
  const garbled: Word[] = [];
  /** Several different signs side by side, which can be a word or a rating. */
  const groups: Word[] = [];
  // Letters that are lost have the font of the word they are in, and icons don't.
  const isLetterLost = ({ start, text }: Word) =>
    [...text.matchAll(INSIDE_WORD)].some(
      ({ index, 0: { length } }) =>
        runOf(start + index) === runOf(start + index + length - 1),
    );
  for (const word of words) {
    const signs = word.text.match(MEANINGLESS) ?? [];
    const run = runOf(word.start);
    if (run && codedFonts.has(run.font)) garbled.push(word);
    else if (WRONG_ENCODING.test(word.text)) garbled.push(word);
    else if (signs.length === 0) continue;
    else if (word.text.includes("\uFFFD\uFFFD\uFFFD") || isLetterLost(word)) {
      garbled.push(word);
    } else if (new Set(signs).size > 2) {
      (signs.every((sign) => /\p{Co}/u.test(sign)) ? groups : garbled).push(word);
    } else icons.push(word);
  }
  const signsInGroups = new Set(groups.flatMap(({ text }) => text.match(MEANINGLESS) ?? []));
  (signsInGroups.size > MAX_RATING_SIGNS ? garbled : icons).push(...groups);
  // Letters that each stand alone, because they are far apart.
  const different = new Set(icons.flatMap(({ text }) => text.match(MEANINGLESS) ?? []));
  const isSpreadOut = different.size > MAX_ICONS;
  if (isSpreadOut) garbled.push(...icons.splice(0));

  if (garbled.length === 0) {
    return { isThroughout: false, findings: strayCharacters(pdf, icons) };
  }

  garbled.sort((a, b) => a.start - b.start);
  // Where the name should be. Without it, nobody can find the person.
  const firstLine = toLines(pdf.text).find(({ text }) => text.trim() !== "")!;
  const isSerious =
    garbled.length >= MIN_GARBLED_WORDS ||
    garbled.length > GARBLED_SHARE * words.length ||
    garbled[0]!.start < firstLine.start + firstLine.text.length;
  // A short word in garbled text looks like an icon, but has the same font.
  const garbledFonts = new Set(garbled.map(({ start }) => runOf(start)?.font));
  const isInGarbledFont = ({ start }: Word) => garbledFonts.has(runOf(start)?.font);
  const others = icons.filter((word) => !isInGarbledFont(word));
  const all = garbled.length + icons.length - others.length;
  return {
    isThroughout: all >= THROUGHOUT_SHARE * words.length,
    findings: [
      garbledText(pdf, garbled, all / words.length, isSerious),
      ...strayCharacters(pdf, others, garbledFonts),
    ],
  };
}

function garbledText(
  pdf: ParsedPdf,
  garbled: Word[],
  part: number,
  isSerious: boolean,
): Finding {
  const lineAt = lineFinder(pdf.text);
  const samples = new Map<number, string>();
  for (const { start } of garbled) {
    if (samples.size === 3) break;
    const line = lineAt(start);
    if (samples.has(line.start)) continue;
    samples.set(line.start, quote(line.text.slice(start - line.start), 40));
  }
  const isWrongEncoding =
    garbled.filter(({ text }) => WRONG_ENCODING.test(text)).length > garbled.length / 2;
  const hasSigns = garbled.some(({ text }) => count(text, MEANINGLESS) > 0);
  const where = runsBetween(pdf, garbled[0]!.start, garbled[0]!.end);
  return {
    type: "garbled-text",
    severity: isSerious ? "critical" : "warning",
    title: isSerious
      ? "Text comes out as garbled characters"
      : "A few words come out garbled",
    evidence: [
      `Of the words in the Extracted Text, ${share(part)} come out wrong, such as ${list([...new Set(samples.values())])}.`,
      ...(hasSigns ? [EXPLAIN_SIGN] : []),
    ].join(" "),
    likelyCause: isWrongEncoding
      ? "Accented letters and punctuation were turned into other characters before or while the PDF was made. This happens when text is copied or converted between programs that store letters differently."
      : "A font in the PDF doesn’t say which letter each of its shapes stands for. The page looks right, but copying or parsing the text gives the wrong characters.",
    fix: isWrongEncoding
      ? "Correct those words in your original resume and export it again. Then open the new PDF, copy some text from it and paste it elsewhere to check it."
      : "Export the resume again from the program you wrote it in, using “Save as PDF” and not a PDF printer. If that doesn’t help, change to a common font such as Arial, Calibri or Georgia first. To check the new PDF, copy some text from it and paste it elsewhere.",
    ...(where.length > 0 && { location: toLocation(where) }),
  };
}

const EXPLAIN_SIGN = "A □ here is a code that stands for no ordinary character.";

function strayCharacters(
  pdf: ParsedPdf,
  words: Word[],
  garbledFonts = new Set<number | undefined>(),
): Finding[] {
  const lineAt = lineFinder(pdf.text);
  const places = new Map<string, { start: number; end: number; times: number }>();
  const add = (sign: string, start: number, end: number) => {
    const place = places.get(sign);
    if (place) place.times++;
    else places.set(sign, { start, end, times: 1 });
  };

  for (const { start, end, text } of words) {
    const line = lineAt(start);
    const isFirst = line.text.slice(0, start - line.start).trim() === "";
    if (isFirst && WORD_BULLET.test(text)) continue;
    const signs = text.match(MEANINGLESS);
    add(signs ? [...new Set(signs)].join("") : text, start, end);
  }
  const iconFonts = pdf.fonts.map(
    ({ name }) => ICON_FONT.test(name) || ICON_FONT_ANY_CASE.test(name),
  );
  for (const { start, end, font } of pdf.runs) {
    if (!iconFonts[font] || garbledFonts.has(font)) continue;
    const text = pdf.text.slice(start, end).trim();
    // Signs that came out as signs, such as "✉" or a bullet, are what they seem.
    if (text.length > LONGEST_ICON || !/[!-~\p{L}\p{N}]/u.test(text)) continue;
    if (count(text, MEANINGLESS) === 0) add(text, start, end);
  }
  if (places.size === 0) return [];

  const ordered = [...places].sort(([, a], [, b]) => a.start - b.start);
  const listed = ordered.slice(0, MAX_LISTED).map(([sign, { start, times }]) => {
    const line = lineAt(start);
    const around = quote(line.text.slice(Math.max(start - line.start - 20, 0)), 40);
    const itself = quote(sign, 20);
    const often = times > 1 ? ` (${times} times)` : "";
    return around === itself ? `${itself}${often}` : `${itself} in ${around}${often}`;
  });
  const more = ordered.length - listed.length;
  if (more > 0) listed.push(`${more} more`);
  const first = ordered[0]![1];
  const where = runsBetween(pdf, first.start, first.end);
  return [
    {
      type: "stray-characters",
      severity: "note",
      title: "Icons or symbols come out as stray characters",
      evidence: [
        `The Extracted Text has ${list(listed)}.`,
        ...(ordered.some(([sign]) => count(sign, MEANINGLESS) > 0) ? [EXPLAIN_SIGN] : []),
      ].join(" "),
      likelyCause:
        "An icon or symbol comes from a special font, which draws a picture in place of a letter or an unused code. Parsers ignore the picture and keep the letter or code.",
      fix: "If the text next to it is right, you can leave it. To be safe, replace icons with words, such as Phone and Email, or remove them.",
      ...(where.length > 0 && { location: toLocation(where) }),
    },
  ];
}

const MIN_LETTERS_TO_JUDGE = 20;

/**
 * The fonts whose text is only codes that happen to look like letters. Fonts that
 * give no meanings don't prove that, because codes can be right by chance.
 */
function fontsWithoutLetters({ text, runs, fonts }: ParsedPdf): Set<number> {
  const texts = fonts.map(() => [] as string[]);
  for (const { font, start, end } of runs) texts[font]?.push(text.slice(start, end));
  return new Set(
    fonts.flatMap(({ showsCodes }, font) => {
      const written = texts[font]!.join(" ");
      return (showsCodes && isShifted(written)) || isPunctuation(written) ? [font] : [];
    }),
  );
}

/** Most fonts number their glyphs like ASCII, from this much lower. */
const GLYPH_OFFSET = 29;

/** Whether text only has as many vowels as English after moving each letter. */
function isShifted(text: string): boolean {
  const vowels = (letters: string) => {
    const all = count(letters, /[a-z]/gi);
    return all < MIN_LETTERS_TO_JUDGE ? undefined : count(letters, /[aeiou]/gi) / all;
  };
  const moved = vowels(
    text.replace(/\S/g, (letter) =>
      String.fromCharCode(letter.charCodeAt(0) + GLYPH_OFFSET),
    ),
  );
  const asIs = vowels(text) ?? 0;
  return moved !== undefined && moved > 0.28 && asIs < 0.22;
}

/** Whether a font has the codes of punctuation where a text has its letters. */
function isPunctuation(text: string): boolean {
  const signs = text.match(/[!"#$%&'*+<=>?@[\\\]^_`{}~;]/g) ?? [];
  const all = count(text, /\S/g);
  return (
    all >= MIN_LETTERS_TO_JUDGE &&
    new Set(signs).size >= 6 &&
    signs.length > 0.3 * all &&
    count(text, /\p{L}/gu) < 0.3 * all
  );
}

// ---- Hidden text ----

/** One letter alone can be a leftover that nobody meant to hide. */
const MIN_HIDDEN_LETTERS = 2;

const REASONS: Record<HiddenText["reason"], string> = {
  invisible: "is there but isn’t drawn",
  tiny: "is too small to read",
  covered: "is covered by something drawn on top of it",
  background: "has the same colour as what is behind it",
};

export function hiddenText(
  pdf: ParsedPdf,
  { contact: { name, email, phone, location, links } }: ParsedProfile,
): Finding[] {
  const scans = largeImages(pdf);
  const isShadow = shadowFinder(pdf);
  const places: HiddenText[] = [];
  for (const part of pdf.hidden) {
    if (isTextOfScan(part, scans) || isShadow(part)) continue;
    const last = places.at(-1);
    if (
      last?.reason === part.reason &&
      last.page === part.page &&
      pdf.text.slice(last.end, part.start).trim() === ""
    ) {
      last.end = part.end;
      last.region = union([last.region, part.region]);
    } else places.push({ ...part });
  }
  const hidden = places.filter(
    ({ start, end }) => count(pdf.text.slice(start, end), LETTER) >= MIN_HIDDEN_LETTERS,
  );
  const [first] = hidden;
  if (!first) return [];

  const listed = hidden
    .slice(0, MAX_LISTED)
    .map(
      ({ start, end, page, reason }) =>
        `${quote(pdf.text.slice(start, end), 80)} on page ${page} ${REASONS[reason]}.`,
    );
  const more = hidden.length - listed.length;
  if (more > 0) listed.push(`And ${more} more.`);

  const isHidden = ({ start, end }: TextRun, value: string) =>
    hidden.some(
      (part) =>
        part.start < end &&
        part.end > start &&
        pdf.text.slice(part.start, part.end).includes(value),
    );
  const taken = [name, email, phone, location, ...links]
    .filter((field): field is KnownField => field.status !== "missing")
    .filter(({ value }) => {
      const drawn = occurrences(pdf, value);
      return drawn.length > 0 && drawn.every((runs) => runs.some((run) => isHidden(run, value)));
    });
  if (taken.length > 0) {
    listed.push(
      `The Parsed Profile has ${list(taken.map(({ value }) => quote(value, 80)))} only from there.`,
    );
  }
  return [
    {
      type: "hidden-text",
      severity: "warning",
      title: "Hidden text",
      evidence: listed.join(" "),
      likelyCause:
        "It was left over from a template or an earlier version, or was hidden on purpose, such as a list of keywords. Parsers read it like any other text, and a person who sees it in the results may think that you tried to trick them.",
      fix: "Delete the text if you don’t need it. If you do, give it an ordinary size and a colour that stands out, then export the PDF again.",
      location: { page: first.page, region: first.region },
    },
  ];
}

/** How many copies of the same text to compare with, in case a hostile PDF has many. */
const MAX_COPIES = 50;

/**
 * Finds hidden text that has a copy anyone can see in the same place. Browsers
 * and design programs draw it for shadows.
 */
function shadowFinder({ text, runs, hidden }: ParsedPdf): (part: HiddenText) => boolean {
  const starts = new Set(hidden.map(({ start }) => start));
  const visible = new Map<string, TextRun[]>();
  for (const run of hidden.length > 0 ? runs : []) {
    if (starts.has(run.start)) continue;
    const written = text.slice(run.start, run.end).trim();
    const copies = visible.get(written) ?? [];
    if (copies.length < MAX_COPIES) copies.push(run);
    visible.set(written, copies);
  }
  return ({ start, end, page, region }) =>
    (visible.get(text.slice(start, end).trim()) ?? []).some(
      (run) => run.page === page && isInside(region, run.region),
    );
}

// ---- Large images ----

/** Bigger than a portrait, a logo or a banner across the top. */
const LARGE_SHARE = 0.2;
const LARGE_HEIGHT = 0.25;
const LARGE_WIDTH = 0.2;

/** About 30 for each inch. Letters need more, but a stretched colour has less. */
const MIN_PIXELS_PER_POINT = 0.4;

/** An image under this many letters, if it covers a whole page, is a background. */
const LETTERS_ON_BACKGROUND = 200;

type LargeImage = {
  page: number;
  share: number;
  location: Location & { region: Region };
  /** Whether hidden text covers it, as programs that recognise text add. */
  hasHiddenText: boolean;
};

export function largeImage(pdf: ParsedPdf): Finding[] {
  const images = largeImages(pdf);
  const [first] = images;
  if (!first) return [];

  const finding = {
    type: "large-image",
    severity: "warning",
    location: first.location,
  } as const;
  const listed = images
    .slice(0, MAX_LISTED)
    .map(
      ({ page, share: part, hasHiddenText }) =>
        `An image covers ${share(part)} of page ${page}${hasHiddenText ? ", with a layer of hidden text over or under it" : ""}.`,
    );
  const more = images.length - listed.length;
  if (more > 0) listed.push(`And ${more} more.`);

  if (images.every(({ hasHiddenText }) => hasHiddenText)) {
    return [
      {
        ...finding,
        title: "Scanned page with added text",
        evidence: `${listed.join(" ")} A parser reads only that layer.`,
        likelyCause:
          "The resume was scanned, and a program then guessed the words in the picture. It can guess wrong, and you can’t see its mistakes on the page.",
        fix: "Export the resume as a PDF from the program you wrote it in. If you can’t, compare the Extracted Text with the page and look for mistakes.",
      },
    ];
  }
  return [
    {
      ...finding,
      title: "Large image that may contain text",
      evidence: `${listed.join(" ")} We don’t read what is in a picture, and neither do many parsers.`,
      likelyCause:
        "Part of the resume was scanned, or was added as a picture or a screenshot. Any words in it are missing from the Extracted Text.",
      fix: "If the image has words in it, type them as ordinary text and export the PDF again. If it is only a picture, you can leave it.",
    },
  ];
}

const isTextOfScan = ({ page, region, reason }: HiddenText, scans: LargeImage[]) =>
  isUndrawn(reason) &&
  scans.some(
    (scan) =>
      scan.hasHiddenText && scan.page === page && isInside(region, scan.location.region),
  );

/** How programs that recognise text hide it: without ink, or under the scan. */
const isUndrawn = (reason: HiddenText["reason"]) =>
  reason === "invisible" || reason === "covered";

/** Whether the middle of a region is in another. */
function isInside({ x, y, width, height }: Region, outer: Region): boolean {
  const across = x + width / 2;
  const down = y + height / 2;
  return (
    across >= outer.x &&
    across <= outer.x + outer.width &&
    down >= outer.y &&
    down <= outer.y + outer.height
  );
}

/** Images that could hold text, without those that only lie behind text. */
function largeImages(pdf: ParsedPdf): LargeImage[] {
  const all = coveringImages(pdf);
  const backgrounds = all.filter(({ isBackground }) => isBackground);
  // The last page often has little text on the same background.
  return all.filter((image) => !backgrounds.some((other) => looksSame(image, other)));
}

const looksSame = (a: CoveringImage, b: CoveringImage) =>
  Math.abs(a.detail - b.detail) < 0.01 &&
  (["x", "y", "width", "height"] as const).every(
    (side) => Math.abs(a.location.region[side] - b.location.region[side]) < 0.01,
  );

type CoveringImage = LargeImage & {
  /** The most pixels it has for each point on the page. */
  detail: number;
  isBackground: boolean;
};

function coveringImages(pdf: ParsedPdf): CoveringImage[] {
  return pdf.pages.flatMap(({ images }, index) => {
    const page = index + 1;
    const joined = joinImages(
      images
        .filter(({ pixelsPerPoint }) => pixelsPerPoint >= MIN_PIXELS_PER_POINT)
        .map(({ region }) => region),
    );
    return joined.flatMap(({ region, share }) => {
      if (
        share < LARGE_SHARE ||
        region.height < LARGE_HEIGHT ||
        region.width < LARGE_WIDTH
      ) {
        return [];
      }
      const lettersIn = (parts: PlacedText[]) =>
        parts
          .filter((part) => part.page === page && isInside(part.region, region))
          .reduce((sum, { start, end }) => sum + count(pdf.text.slice(start, end), LETTER), 0);
      const all = lettersIn(pdf.runs);
      const invisible = lettersIn(pdf.hidden.filter(({ reason }) => isUndrawn(reason)));
      return [
        {
          page,
          share,
          location: { page, region },
          hasHiddenText: invisible >= MIN_HIDDEN_LETTERS,
          isBackground: all - invisible >= LETTERS_ON_BACKGROUND * share,
          detail: images.reduce(
            (most, image) =>
              isInside(image.region, region) ? Math.max(most, image.pixelsPerPoint) : most,
            0,
          ),
        },
      ];
    });
  });
}

/** Each page is divided into this many squares both ways, to join images. */
const SQUARES = 50;

/** Joins images that touch, because some programs cut a picture into strips. */
function joinImages(regions: Region[]): { region: Region; share: number }[] {
  const isCovered = new Uint8Array(SQUARES * SQUARES);
  let left = isCovered.length;
  for (const { x, y, width, height } of regions) {
    if (left === 0) break;
    // The squares whose middle is in the image.
    const first = (at: number) => Math.max(Math.ceil(at * SQUARES - 0.5), 0);
    for (let row = first(y); row < SQUARES && (row + 0.5) / SQUARES <= y + height; row++) {
      for (let column = first(x); column < SQUARES && (column + 0.5) / SQUARES <= x + width; column++) {
        const square = row * SQUARES + column;
        if (!isCovered[square]) left--;
        isCovered[square] = 1;
      }
    }
  }

  const joined: { region: Region; share: number }[] = [];
  for (let start = 0; start < isCovered.length; start++) {
    if (!isCovered[start]) continue;
    isCovered[start] = 0;
    const group = [start];
    for (const square of group) {
      const column = square % SQUARES;
      for (const next of [
        square - SQUARES,
        square + SQUARES,
        ...(column > 0 ? [square - 1] : []),
        ...(column < SQUARES - 1 ? [square + 1] : []),
      ]) {
        if (!isCovered[next]) continue;
        isCovered[next] = 0;
        group.push(next);
      }
    }
    joined.push({
      region: union(
        group.map((square) => ({
          x: (square % SQUARES) / SQUARES,
          y: Math.floor(square / SQUARES) / SQUARES,
          width: 1 / SQUARES,
          height: 1 / SQUARES,
        })),
      ),
      share: group.length / isCovered.length,
    });
  }
  return joined;
}

// ---- Wording ----

const share = (part: number) =>
  part >= 0.995 ? "all" : part < 0.01 ? "less than 1%" : `about ${Math.round(part * 100)}%`;

/** Joins parts of a sentence with commas and an "and". */
const list = (parts: string[]) =>
  parts.length < 2
    ? parts.join("")
    : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;

/**
 * Quotes text so that it can't upset the sentence around it. That leaves out
 * line breaks, codes that show as nothing, and those that turn text around.
 */
function quote(text: string, longest: number): string {
  const safe = Array.from(
    text.replace(/\s+/g, " ").replace(MEANINGLESS, "□").replace(/\p{Cf}/gu, "").trim(),
  );
  return safe.length > longest
    ? `“${safe.slice(0, longest).join("").trim()}…”`
    : `“${safe.join("")}”`;
}

const runsBetween = ({ runs }: ParsedPdf, start: number, end: number) =>
  runs.filter((run) => run.end > start && run.start < end);

/** Finds the run that a place in the text is in. */
function runFinder(runs: TextRun[]) {
  return (at: number): TextRun | undefined => {
    let low = 0;
    let high = runs.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (runs[middle]!.end <= at) low = middle + 1;
      else high = middle;
    }
    const run = runs[low];
    return run && run.start <= at ? run : undefined;
  };
}
