// Follows how a page is drawn, to learn what its text alone doesn't tell: which
// letters nobody can see, and where the images are. Nothing is rendered.
import { OPS } from "pdfjs-dist/legacy/build/pdf.mjs";

/** Why nobody can see a letter that a machine reads. */
export type HiddenReason = "invisible" | "tiny" | "background" | "covered";

/** A letter or other sign, in the order it is drawn. Spaces are left out. */
export type DrawnGlyph = {
  /** What it stands for, which can be several letters. */
  text: string;
  /** Where it starts, in the PDF's own coordinates, as text items give it. */
  x: number;
  y: number;
  box: Box;
  /** Left out when it can be seen, or when that isn't certain. */
  hidden?: HiddenReason;
};

export type DrawnImage = {
  /** The part of it that shows, in the PDF's own coordinates. */
  box: Box;
  /** How many pixels it has for each point on the page, where it has fewest. */
  pixelsPerPoint: number;
};

export type DrawnFont = {
  /** As the PDF gives it, or empty. */
  name: string;
  /** Whether each letter came out as nothing but its own code in the font. */
  showsCodes: boolean;
};

export type Drawing = {
  glyphs: DrawnGlyph[];
  images: DrawnImage[];
  /** By PDF.js's name for them, which text items use too. */
  fonts: Map<string, DrawnFont>;
};

export type Box = [left: number, bottom: number, right: number, top: number];
type Matrix = [number, number, number, number, number, number];

/** What PDF.js says about a font. Its types leave most of this out. */
export type PdfJsFont = {
  name?: string;
  composite?: boolean;
  isType3Font?: boolean;
  vertical?: boolean;
  fontMatrix?: number[];
};

type PdfJsGlyph = {
  unicode: string;
  originalCharCode?: number;
  width: number;
  vmetric?: number[] | null;
  isSpace: boolean;
};

/** Below this, in points on a page of ordinary width, nobody can read text. */
const TINY_POINTS = 3;
const ORDINARY_WIDTH = 612;

/** How little of its colour something can have before nobody sees it. */
const TRANSPARENT = 0.1;
const OPAQUE = 0.99;

/** The most that two colours can differ, out of 255, and still look the same. */
const SAME_COLOUR = 10;

/** Thinner shapes are lines or strips, which say little about their neighbours. */
const THINNEST_AREA = 2;

/** Limits how long a hostile page can keep us comparing shapes with letters. */
const MAX_LOOKUPS = 20_000_000;

/** Something painted over part of the page. The colour is null when unknown. */
type Area = { box: Box; colour: string | null };

type State = {
  matrix: Matrix;
  textMatrix: Matrix;
  lineMatrix: Matrix;
  font: PdfJsFont | undefined;
  drawnFont: DrawnFont | undefined;
  fontSize: number;
  horizontalScale: number;
  charSpacing: number;
  wordSpacing: number;
  leading: number;
  rise: number;
  mode: number;
  fill: string | null;
  stroke: string | null;
  fillOpacity: number;
  strokeOpacity: number;
  /** What the drawings that this one is part of leave of its colour. */
  groupOpacity: number;
  lineWidth: number;
  /** Whether a mask or a way of mixing colours makes the result unknowable. */
  isMasked: boolean;
  isBlended: boolean;
  /** Whether PDF.js has just prepared to draw an image that has a mask. */
  isImageMasked: boolean;
  /** Everything outside this is cut off. */
  clip: Box;
  /** Whether everything inside it shows. */
  isClipExact: boolean;
};

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

const PAPER = "#ffffff";

/** Follows the drawing instructions that PDF.js made of one page. */
export function readDrawing(
  { fnArray, argsArray }: { fnArray: number[]; argsArray: unknown[] },
  view: number[],
  findFont: (name: string) => PdfJsFont | undefined,
): Drawing {
  const page = toBox(view);
  const scale =
    ORDINARY_WIDTH / (Math.min(page[2] - page[0], page[3] - page[1]) || ORDINARY_WIDTH);
  const glyphs: DrawnGlyph[] = [];
  const images: DrawnImage[] = [];
  const fonts = new Map<string, DrawnFont>();
  const areas: Area[] = [];
  let lookups = 0;
  /** Whether each part we are in belongs to a layer, which can be switched off. */
  const layers: boolean[] = [];

  let state: State = {
    matrix: IDENTITY,
    textMatrix: IDENTITY,
    lineMatrix: IDENTITY,
    font: undefined,
    drawnFont: undefined,
    fontSize: 0,
    horizontalScale: 1,
    charSpacing: 0,
    wordSpacing: 0,
    leading: 0,
    rise: 0,
    mode: 0,
    fill: "#000000",
    stroke: "#000000",
    fillOpacity: 1,
    strokeOpacity: 1,
    groupOpacity: 1,
    lineWidth: 1,
    isMasked: false,
    isBlended: false,
    isImageMasked: false,
    clip: page,
    isClipExact: true,
  };
  const saved: State[] = [];
  const save = () => saved.push({ ...state });
  const restore = () => {
    state = saved.pop() ?? state;
  };

  const clipTo = (box: Box, isExact: boolean) => {
    state.clip = intersect(state.clip, box);
    state.isClipExact &&= isExact;
  };

  /**
   * Remembers what is painted, because text can be on top of it, and marks the
   * text that it covers. `hidesAll` is for what has more than one colour.
   */
  const paint = (
    box: Box,
    colour: string | null,
    opacity: number,
    hidesAll = colour !== null,
  ) => {
    if (opacity * state.groupOpacity < 1 - OPAQUE) return;
    const visible = intersect(state.clip, box);
    if (isEmpty(visible)) return;
    const isCertain =
      visible[2] - visible[0] >= THINNEST_AREA &&
      visible[3] - visible[1] >= THINNEST_AREA &&
      state.isClipExact &&
      !state.isMasked &&
      !state.isBlended &&
      !layers.includes(true) &&
      opacity * state.groupOpacity >= OPAQUE;
    areas.push({ box: visible, colour: isCertain ? colour : null });
    if (!isCertain || !hidesAll) return;
    if ((lookups += glyphs.length) > MAX_LOOKUPS) return;
    for (const glyph of glyphs) {
      if (!glyph.hidden && isWithin(glyph.box, visible)) glyph.hidden = "covered";
    }
  };

  /** The colour behind a point, or null when it isn't certain. */
  const colourBehind = (x: number, y: number): string | null => {
    for (let i = areas.length - 1; i >= 0; i--) {
      if (++lookups > MAX_LOOKUPS) return null;
      const { box, colour } = areas[i]!;
      if (x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3]) return colour;
    }
    return PAPER;
  };

  const whyHidden = (box: Box, size: number): HiddenReason | undefined => {
    const { mode, clip } = state;
    // Letters of this kind of font are drawings, which have sizes, colours and
    // rules of their own.
    const isDrawn = state.font?.isType3Font === true;
    if (mode === 3 && !isDrawn) return "invisible";
    if (
      box[2] < clip[0] - 1 ||
      box[0] > clip[2] + 1 ||
      box[3] < clip[1] - 1 ||
      box[1] > clip[3] + 1
    ) {
      return "invisible";
    }
    // Only cuts a shape out of what is drawn next, such as a gradient.
    if (mode === 7) return undefined;

    const kind = isDrawn ? 0 : mode % 4;
    const inks = [
      ...(kind !== 1 ? [{ colour: state.fill, opacity: state.fillOpacity }] : []),
      ...(kind !== 0 ? [{ colour: state.stroke, opacity: state.strokeOpacity }] : []),
    ];
    if (inks.every(({ opacity }) => opacity * state.groupOpacity < TRANSPARENT)) {
      return "invisible";
    }
    if (isDrawn) return undefined;
    if (size * scale < TINY_POINTS) return "tiny";
    if (state.isMasked || state.isBlended) return undefined;
    if (inks.some(({ colour }) => colour === null)) return undefined;
    const behind = colourBehind((box[0] + box[2]) / 2, (box[1] + box[3]) / 2);
    return behind !== null && inks.every(({ colour }) => looksLike(colour!, behind))
      ? "background"
      : undefined;
  };

  // The rest of the text state is kept as PDF.js's getTextContent does, down to
  // what it skips, so that each letter can be found in what that returns.
  const advance = (along: number) => {
    if (along === 0) return;
    const isVertical = state.font?.vertical === true;
    const right = isVertical ? 0 : along * state.horizontalScale;
    const up = isVertical ? along : 0;
    // The same as multiplying with a move, which is too slow for every letter.
    const [a, b, c, d, x, y] = state.textMatrix;
    state.textMatrix = [a, b, c, d, a * right + c * up + x, b * right + d * up + y];
  };

  const showText = (parts: (PdfJsGlyph | number | null)[]) => {
    const { font, fontSize, drawnFont } = state;
    if (!font || !drawnFont) return;
    const isVertical = font.vertical === true;
    const direction = isVertical ? -1 : 1;
    const unit = (font.fontMatrix?.[0] ?? 0.001) * fontSize;
    const size: Matrix = [
      fontSize * state.horizontalScale,
      0,
      0,
      fontSize,
      0,
      state.rise,
    ];

    let follows = false;
    for (const part of parts) {
      if (part === null) continue;
      if (typeof part === "number") {
        if (part === 0) continue;
        // PDF.js adds the space between letters here only if none came before.
        advance((-part * fontSize) / 1000 + (follows ? 0 : state.charSpacing));
        follows = false;
        continue;
      }
      follows = true;
      const kind = kindOf(part.unicode);
      if (kind === "format") continue;
      const width = (isVertical ? (part.vmetric?.[0] ?? 0) : part.width) * unit;
      const space =
        direction * state.charSpacing + (part.isSpace ? state.wordSpacing : 0);
      if (kind === "space") {
        advance(isVertical ? width - space : width + space);
        continue;
      }
      if (part.unicode !== String.fromCharCode(part.originalCharCode ?? -1)) {
        drawnFont.showsCodes = false;
      }

      const [a, b, c, d, x, y] = multiply(multiply(state.matrix, state.textMatrix), size);
      const high = Math.hypot(c, d);
      const wide = Math.hypot(a, b);
      if (isOnPage(x, y, width, isVertical)) {
        const reach = fontSize ? width / fontSize : 0;
        const corners = isVertical
          ? [-0.5, 0.5].flatMap((right) => [0, reach].map((up) => [right, up] as const))
          : [0, reach].flatMap((right) => [-0.2, 0.8].map((up) => [right, up] as const));
        const box = around(
          corners.map(([right, up]) => [x + a * right + c * up, y + b * right + d * up]),
        );
        const hidden = whyHidden(box, Math.min(high, 2 * wide));
        glyphs.push({ text: part.unicode, x, y, box, ...(hidden && { hidden }) });
        // An icon can be a shape with a letter on top.
        if (!hidden && /[\p{Co}\p{So}]/u.test(part.unicode)) {
          paint(box, null, state.fillOpacity);
        }
      }
      advance(kind === "mark" ? 0 : width);
      advance(isVertical ? -space : space);
    }
  };

  const isOnPage = (x: number, y: number, width: number, isVertical: boolean) =>
    isVertical
      ? x >= page[0] && x <= page[2] && y + width >= page[1] && y <= page[3]
      : x + width >= page[0] && x <= page[2] && y >= page[1] && y <= page[3];

  const nextLine = (x: number, y: number) => {
    state.lineMatrix = multiply(state.lineMatrix, [1, 0, 0, 1, x, y]);
    state.textMatrix = state.lineMatrix;
  };

  const paintImage = (width: number, height: number, isOpaque: boolean) => {
    const { matrix } = state;
    const box = intersect(state.clip, transformBox([0, 0, 1, 1], matrix));
    paint(box, null, state.fillOpacity, isOpaque && isUpright(matrix));
    if (isEmpty(box) || state.fillOpacity * state.groupOpacity < TRANSPARENT) return;
    images.push({
      box,
      pixelsPerPoint: Math.min(
        width / Math.hypot(matrix[0], matrix[1]),
        height / Math.hypot(matrix[2], matrix[3]),
      ),
    });
  };

  let clipsNext = false;
  /** How many drawings deep we are in one that is only a mask. */
  let maskDepth = 0;

  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i]!;
    const args = (argsArray[i] ?? []) as [never, never, never];
    if (maskDepth > 0) {
      if (fn === OPS.beginGroup) maskDepth++;
      if (fn === OPS.endGroup) maskDepth--;
      continue;
    }
    switch (fn) {
      case OPS.save:
        save();
        break;
      case OPS.restore:
        restore();
        break;
      case OPS.transform:
        state.matrix = multiply(state.matrix, args as unknown as Matrix);
        break;
      case OPS.beginMarkedContent:
      case OPS.beginMarkedContentProps:
        layers.push((args[0] as unknown) === "OC");
        break;
      case OPS.endMarkedContent:
        layers.pop();
        break;
      case OPS.setGState:
        // PDF.js does only this before an image with a mask, and undoes it after.
        state.isImageMasked =
          fnArray[i - 1] === OPS.save &&
          (args[0] as unknown[]).length === 1 &&
          (args[0] as [string, unknown][])[0]?.[0] === "SMask";
        for (const [key, value] of args[0] as [string, unknown][]) {
          if (key === "ca") state.fillOpacity = Number(value);
          if (key === "CA") state.strokeOpacity = Number(value);
          if (key === "LW") state.lineWidth = Number(value);
          if (key === "SMask") state.isMasked = value !== false;
          if (key === "BM") state.isBlended = value !== "source-over";
          if (key === "Font") setFont(...(value as [string, number]));
        }
        break;

      case OPS.beginGroup: {
        const { smask } = args[0] as { smask?: unknown };
        if (smask) {
          maskDepth = 1;
          break;
        }
        save();
        state.groupOpacity *= state.fillOpacity;
        state.fillOpacity = 1;
        state.strokeOpacity = 1;
        const { bbox, matrix } = args[0] as { bbox?: number[]; matrix?: Matrix };
        if (bbox) clipToBox(bbox, matrix ? multiply(state.matrix, matrix) : state.matrix);
        break;
      }
      case OPS.endGroup:
        restore();
        break;
      case OPS.paintFormXObjectBegin: {
        save();
        const [matrix, bbox] = args as unknown as [Matrix | null, number[] | null];
        if (matrix) state.matrix = multiply(state.matrix, matrix);
        if (bbox) clipToBox(bbox, state.matrix);
        break;
      }
      case OPS.paintFormXObjectEnd:
        restore();
        break;

      case OPS.setFillRGBColor:
        state.fill = args[0];
        break;
      case OPS.setStrokeRGBColor:
        state.stroke = args[0];
        break;
      case OPS.setFillColorN:
      case OPS.setFillTransparent:
        state.fill = null;
        break;
      case OPS.setStrokeColorN:
      case OPS.setStrokeTransparent:
        state.stroke = null;
        break;
      case OPS.setLineWidth:
        state.lineWidth = args[0];
        break;

      case OPS.clip:
      case OPS.eoClip:
        clipsNext = true;
        break;
      case OPS.constructPath:
        paintPath(...(args as unknown as PathArgs));
        break;
      case OPS.shadingFill:
        paint(state.clip, null, state.fillOpacity);
        break;

      case OPS.paintImageXObject:
        paintImage(args[1], args[2], !state.isImageMasked);
        break;
      case OPS.paintInlineImageXObject:
      case OPS.paintImageMaskXObject: {
        const { width, height } = args[0] as { width: number; height: number };
        paintImage(width, height, fn === OPS.paintInlineImageXObject);
        break;
      }
      case OPS.paintSolidColorImageMask:
        paintImage(1, 1, false);
        break;

      case OPS.beginText:
        state.textMatrix = IDENTITY;
        state.lineMatrix = IDENTITY;
        break;
      case OPS.endText:
        // Text can also be what later drawings are cut to.
        if (state.mode >= 4) state.isClipExact = false;
        break;
      case OPS.setFont:
        setFont(args[0], args[1]);
        break;
      case OPS.setTextRenderingMode:
        state.mode = args[0];
        break;
      case OPS.setCharSpacing:
        state.charSpacing = args[0];
        break;
      case OPS.setWordSpacing:
        state.wordSpacing = args[0];
        break;
      case OPS.setHScale:
        state.horizontalScale = args[0] / 100;
        break;
      case OPS.setLeading:
        state.leading = args[0];
        break;
      case OPS.setTextRise:
        state.rise = args[0];
        break;
      case OPS.setTextMatrix:
        state.textMatrix = [...(args[0] as number[])] as Matrix;
        state.lineMatrix = state.textMatrix;
        break;
      case OPS.moveText:
        nextLine(args[0], args[1]);
        break;
      case OPS.setLeadingMoveText:
        state.leading = -args[1];
        nextLine(args[0], args[1]);
        break;
      case OPS.nextLine:
        nextLine(0, -state.leading);
        break;
      case OPS.showText:
        showText(args[0]);
        break;
    }
  }
  return { glyphs, images, fonts };

  function setFont(name: string, size: number) {
    const font = findFont(name);
    let drawnFont = fonts.get(name);
    if (!drawnFont) {
      drawnFont = {
        name: font?.name ?? "",
        // Fonts of other kinds have an encoding, which gives letters a meaning.
        showsCodes: font?.composite === true,
      };
      fonts.set(name, drawnFont);
    }
    state.font = font;
    state.drawnFont = drawnFont;
    state.fontSize = size;
  }

  function clipToBox(bbox: number[], matrix: Matrix) {
    clipTo(transformBox(toBox(bbox), matrix), isUpright(matrix));
  }

  function paintPath(...[op, [path], bounds]: PathArgs) {
    const clips = clipsNext;
    clipsNext = false;
    if (!path || !bounds) return;
    const box = transformBox(toBox(bounds), state.matrix);
    const isRectangle = isUpright(state.matrix) && isOneRectangle(path);
    if (FILLS.has(op)) paint(box, isRectangle ? state.fill : null, state.fillOpacity);
    if (STROKES.has(op)) {
      const { matrix } = state;
      const half = (state.lineWidth * Math.hypot(matrix[0], matrix[1])) / 2;
      // A thick line can be a banner, and so can many thin ones side by side. A
      // thin line around something leaves what is inside it as it was.
      const isStraight = Math.min(box[2] - box[0], box[3] - box[1]) < 0.01;
      if (2 * half >= THINNEST_AREA || isStraight) {
        paint(
          [box[0] - half, box[1] - half, box[2] + half, box[3] + half],
          null,
          state.strokeOpacity,
        );
      }
    }
    if (clips) clipTo(box, isRectangle);
  }
}

type PathArgs = [op: number, [path: ArrayLike<number> | null], bounds: ArrayLike<number> | null];

/** Keeps only what `readDrawing` uses of the paths in some instructions. */
export function shrinkPaths({
  fnArray,
  argsArray,
}: {
  fnArray: number[];
  argsArray: unknown[];
}) {
  for (const [i, fn] of fnArray.entries()) {
    if (fn !== OPS.constructPath) continue;
    const [op, [path], bounds] = argsArray[i] as PathArgs;
    if (!path || !bounds) continue;
    argsArray[i] = [
      op,
      isOneRectangle(path) ? ANY_RECTANGLE : ANY_OTHER_PATH,
      Array.from(bounds),
    ] satisfies PathArgs;
  }
}

const FILLS = new Set([
  OPS.fill,
  OPS.eoFill,
  OPS.fillStroke,
  OPS.eoFillStroke,
  OPS.closeFillStroke,
  OPS.closeEOFillStroke,
]);

const STROKES = new Set([
  OPS.stroke,
  OPS.closeStroke,
  OPS.fillStroke,
  OPS.eoFillStroke,
  OPS.closeFillStroke,
  OPS.closeEOFillStroke,
]);

/** How PDF.js writes down a path: each number is followed by its points. */
const MOVE_TO = 0;
const LINE_TO = 1;
const CLOSE_PATH = 4;

/** Whether a path is a single rectangle with level sides. */
function isOneRectangle(path: ArrayLike<number>): boolean {
  const points: [number, number][] = [];
  for (let i = 0; i < path.length; ) {
    const step = path[i]!;
    if (step === CLOSE_PATH) {
      if (i + 1 < path.length) return false;
      break;
    }
    if (step !== (i === 0 ? MOVE_TO : LINE_TO) || points.length > 5) return false;
    points.push([path[i + 1]!, path[i + 2]!]);
    i += 3;
  }
  const last = points.at(-1);
  if (points.length === 5 && last && isSame(last, points[0]!)) points.pop();
  if (points.length !== 4) return false;
  const isLevel = (from: number) =>
    points.every((point, i) => {
      const next = points[(i + 1) % 4]!;
      const side = (i + from) % 2;
      return Math.abs(point[side]! - next[side]!) < 0.01;
    });
  return isLevel(0) || isLevel(1);
}

// Stand for every path of their kind, because only the kind and the bounds matter.
const ANY_RECTANGLE: [number[]] = [
  [MOVE_TO, 0, 0, LINE_TO, 1, 0, LINE_TO, 1, 1, LINE_TO, 0, 1, CLOSE_PATH],
];
const ANY_OTHER_PATH: [number[]] = [[]];

const isSame = (a: [number, number], b: [number, number]) =>
  Math.abs(a[0] - b[0]) < 0.01 && Math.abs(a[1] - b[1]) < 0.01;

const kinds = new Map<string, "space" | "mark" | "format" | "other">();

/** What PDF.js treats differently from other letters. */
function kindOf(text: string) {
  let kind = kinds.get(text);
  if (!kind) {
    if (/^\s+$/u.test(text)) kind = "space";
    else if (/^\p{Mn}+$/u.test(text)) kind = "mark";
    else if (/^\p{Cf}+$/u.test(text)) kind = "format";
    else kind = "other";
    if (kinds.size > 10_000) kinds.clear();
    kinds.set(text, kind);
  }
  return kind;
}

/** Compares two colours written like #16211f. */
function looksLike(a: string, b: string): boolean {
  return [1, 3, 5].every((at) => {
    const channel = (colour: string) => parseInt(colour.slice(at, at + 2), 16);
    return Math.abs(channel(a) - channel(b)) <= SAME_COLOUR;
  });
}

/** Applies `b` first, then `a`. */
function multiply(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

/** Whether level lines stay level, or become upright. */
const isUpright = ([a, b, c, d]: Matrix) =>
  (Math.abs(b) < 1e-3 && Math.abs(c) < 1e-3) ||
  (Math.abs(a) < 1e-3 && Math.abs(d) < 1e-3);

const toBox = (bounds: ArrayLike<number>): Box =>
  around([
    [bounds[0] ?? 0, bounds[1] ?? 0],
    [bounds[2] ?? 0, bounds[3] ?? 0],
  ]);

function around(points: [number, number][]): Box {
  const across = points.map(([x]) => x);
  const up = points.map(([, y]) => y);
  return [Math.min(...across), Math.min(...up), Math.max(...across), Math.max(...up)];
}

const transformBox = ([left, bottom, right, top]: Box, [a, b, c, d, e, f]: Matrix) =>
  around(
    [left, right].flatMap((x) =>
      [bottom, top].map((y): [number, number] => [
        a * x + c * y + e,
        b * x + d * y + f,
      ]),
    ),
  );

/** Can be empty, with its right-hand side to the left of the other. */
const intersect = (a: Box, b: Box): Box => [
  Math.max(a[0], b[0]),
  Math.max(a[1], b[1]),
  Math.min(a[2], b[2]),
  Math.min(a[3], b[3]),
];

/** Whether a box is in another, give or take the edges of a letter. */
const isWithin = (box: Box, outer: Box) =>
  box[0] >= outer[0] - 1 &&
  box[1] >= outer[1] - 1 &&
  box[2] <= outer[2] + 1 &&
  box[3] <= outer[3] + 1;

const isEmpty = ([left, bottom, right, top]: Box) => !(right > left && top > bottom);
