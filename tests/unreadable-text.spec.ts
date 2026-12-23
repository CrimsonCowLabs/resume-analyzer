import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Analysis, FindingType } from "../analysis";
import {
  analysisOfDrawing,
  analysisWith,
  drawPdf,
  drawResume,
} from "./support/draw-resume";
import {
  analysisOf,
  analysisOfRaw,
  fontReading,
  fontWithoutMeanings,
  lines,
  plainResume,
  png,
} from "./support/raw-pdf";

const types = ({ findings }: Analysis) => findings.map(({ type }) => type);

/** The only Finding of a type, which must explain itself. */
function findingOf({ findings }: Analysis, type: FindingType) {
  const found = findings.filter((finding) => finding.type === type);
  expect(found).toHaveLength(1);
  const [finding] = found;
  for (const part of [finding!.evidence, finding!.likelyCause, finding!.fix]) {
    expect(part).toMatch(/\w.*\.$/);
  }
  return finding!;
}

const scan = png(850, 1100);
const FULL_PAGE = { width: 612, height: 792 };

/** Exact enough for something drawn at a place in points on a page of 612 by 792. */
function expectRegion(
  finding: { location?: { region?: Record<string, number> } },
  points: { x: number; y: number; width: number; height: number },
  within = 0.02,
) {
  const region = finding.location?.region;
  const expected = {
    x: points.x / 612,
    y: points.y / 792,
    width: points.width / 612,
    height: points.height / 792,
  };
  for (const [key, value] of Object.entries(expected)) {
    expect(Math.abs((region?.[key] ?? -1) - value), key).toBeLessThan(within);
  }
}

test.describe("no readable text", () => {
  test("is the only Finding of a scan, and says how to export text", async () => {
    const analysis = await analysisOfDrawing((doc) =>
      doc.image(scan, 0, 0, FULL_PAGE),
    );

    expect(types(analysis)).toEqual(["no-readable-text"]);
    const finding = findingOf(analysis, "no-readable-text");
    expect(finding).toMatchObject({
      severity: "critical",
      title: "No readable text",
      evidence: "There is no text at all in this PDF. An image covers all of page 1.",
      likelyCause: expect.stringContaining("scanned"),
      fix: expect.stringContaining("Save as PDF"),
      location: { page: 1 },
    });
    expectRegion(finding, { x: 0, y: 0, ...FULL_PAGE });
  });

  test("covers letters saved as shapes, and highlights the whole page", async () => {
    const analysis = await analysisOfDrawing((doc) => {
      doc.rect(100, 100, 50, 50).fill();
      doc.link(100, 100, 50, 50, "https://example.com/jo-sample");
    });

    expect(types(analysis)).toEqual(["no-readable-text"]);
    const finding = findingOf(analysis, "no-readable-text");
    expect(finding.likelyCause).toContain("shapes");
    expect(finding.location).toEqual({ page: 1 });
  });

  test("covers an empty page and one with only spaces", async () => {
    expect(types(await analysisOfDrawing(() => {}))).toEqual(["no-readable-text"]);
    expect(types(await analysisOfRaw({ content: lines(["(   ) Tj"]) }))).toEqual([
      "no-readable-text",
    ]);
  });

  test("covers page numbers on scanned pages", async () => {
    const analysis = await analysisOfDrawing((doc) => {
      for (const page of [1, 2, 3]) {
        if (page > 1) doc.addPage();
        doc.image(scan, 0, 0, FULL_PAGE).text(`Page ${page} of 3`, 280, 700);
      }
    });

    expect(types(analysis)).toEqual(["no-readable-text"]);
    expect(analysis.findings[0]?.evidence).toContain("a few stray characters");
  });

  test("covers text that is damaged beyond reading", async () => {
    const pdf = await drawPdf((doc) => drawResume(doc, {}));
    // Spoils the compressed drawing instructions, and leaves the rest intact.
    const start = pdf.indexOf("stream\n", pdf.indexOf("/FlateDecode")) + 7;
    pdf.fill(0xff, start, start + 200);

    const analysis = await analysisOf(pdf);

    expect(analysis.extractedText).toBe("");
    expect(types(analysis)).toEqual(["no-readable-text"]);
    expect(analysis.findings[0]?.likelyCause).toContain("damaged");
  });

  test("covers a page number under letters saved as shapes", async () => {
    const analysis = await analysisOfDrawing((doc) =>
      doc.rect(100, 100, 400, 500).fill().text("Page 1 of 1", 280, 700),
    );

    expect(types(analysis)).toEqual(["no-readable-text"]);
  });

  test("isn't reported when an email address can be read beside a picture", async () => {
    const analysis = await analysisOfDrawing((doc) =>
      doc.image(scan, 0, 0, FULL_PAGE).text("Jo Sample jo@example.com", 60, 30),
    );

    expect(types(analysis)).toContain("large-image");
    expect(types(analysis)).not.toContain("no-readable-text");
  });
});

test.describe("garbled text", () => {
  const RESUME = [
    "Jo Sample",
    "Springfield, Illinois",
    "555-010-0199 jo@example.com",
    "Experience",
    "Warehouse Lead, Example Goods, March 2019 to June 2023",
    "Ran a team of twelve across two shifts",
  ];

  test("comes from an embedded font that doesn't name its letters", async () => {
    const font = readFileSync(
      "node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf",
    );
    const pdf = await drawPdf((doc) => drawResume(doc.font(font), {}));
    expect(types(await analysisOf(pdf))).toEqual([]);
    // Without this entry, only the shapes of the letters are left.
    pdf.write("/ToUnicodX", pdf.indexOf("/ToUnicode"), "latin1");

    const analysis = await analysisOf(pdf);

    // Missing contact details would follow from it, so they aren't reported.
    expect(types(analysis)).toEqual(["garbled-text"]);
    const finding = findingOf(analysis, "garbled-text");
    expect(finding).toMatchObject({
      severity: "critical",
      title: "Text comes out as garbled characters",
      likelyCause: expect.stringContaining("font"),
      fix: expect.stringContaining("Export"),
      location: { page: 1, region: { x: expect.any(Number) } },
    });
    expect(finding.evidence).toContain("□");
  });

  test("can look like ordinary letters", async () => {
    // Most fonts number their shapes like this.
    const { font, show } = fontWithoutMeanings((letter) => letter.charCodeAt(0) - 29);
    const analysis = await analysisOfRaw({
      content: lines(RESUME.map(show), "G"),
      fonts: { G: font },
    });

    expect(analysis.extractedText).toContain("-R");
    expect(types(analysis)).toEqual(["garbled-text"]);
  });

  test("isn't reported when a font's numbers happen to be right", async () => {
    const { font, show } = fontWithoutMeanings((letter) => letter.charCodeAt(0));
    for (const text of [RESUME, RESUME.map((line) => line.toUpperCase())]) {
      const analysis = await analysisOfRaw({
        content: lines(text.map(show), "G"),
        fonts: { G: font },
      });

      expect(types(analysis)).toEqual([]);
    }
  });

  for (const [kind, garble] of [
    ["codes for private use", (code: number) => String.fromCharCode(0xe000 + code)],
    ["control characters", (code: number) => String.fromCharCode(code % 8 || 14)],
    ["replacement characters", () => "\uFFFD\uFFFD\uFFFD"],
  ] as const) {
    test(`can be ${kind}`, async () => {
      const text = "Ran a team of twelve across two shifts";
      const garbled = [...text].map((letter) =>
        letter === " " ? " " : garble(letter.charCodeAt(0)),
      );
      const { font, show } = fontReading(garbled.join(""));
      const analysis = await analysisOfRaw({
        content: `${plainResume} ${lines([show(garbled.join(""))], "G", 300)}`,
        fonts: { G: font },
      });

      expect(types(analysis)[0]).toBe("garbled-text");
      expect(types(analysis)).not.toContain("stray-characters");
      // The rest of the resume is still checked, and is fine.
      expect(types(analysis)).not.toContain("no-email");
      const finding = findingOf(analysis, "garbled-text");
      expect(finding.evidence).toMatch(/^Of the words in the Extracted Text, about \d+% come out wrong/);
      expect(finding.evidence).not.toMatch(/[\p{Co}\p{Cc}\uFFFD]/u);
    });
  }

  test("can be accents and punctuation in the wrong encoding", async () => {
    const analysis = await analysisWith({
      body: [
        "Experience",
        "Head of CafÃ©, Example Goods, March 2019 to June 2023",
        "Ran the cafÃ© and its rÃ©sumÃ© workshops",
      ],
    });

    expect(types(analysis)).toEqual(["garbled-text"]);
    const finding = findingOf(analysis, "garbled-text");
    expect(finding.evidence).toContain("CafÃ©");
    expect(finding.evidence).not.toContain("□");
    expect(finding.likelyCause).toContain("Accented letters");
  });

  test("is a Warning when it is only a word or two, unless they are the name", async () => {
    const body = ["Experience", "Head of CafÃ©, Example Goods, March 2019 to June 2023", "Ran a team of twelve across two shifts and trained them"];
    const few = await analysisWith({ body });
    expect(types(few)).toEqual(["garbled-text"]);
    expect(findingOf(few, "garbled-text")).toMatchObject({
      severity: "warning",
      title: "A few words come out garbled",
      evidence: expect.stringContaining("CafÃ©"),
      likelyCause: expect.stringContaining("Accented letters"),
    });

    const name = await analysisWith({ name: "JosÃ© Sample", body: [...body.slice(0, 1), "Warehouse Lead, Example Goods, March 2019 to June 2023", body[2]!] });
    expect(findingOf(name, "garbled-text").severity).toBe("critical");
  });

  test("can be letters that are lost inside words", async () => {
    const words = "of\u0001ce e\u0002ort \uE003nance";
    const { font, show } = fontReading(words);
    const analysis = await analysisOfRaw({
      content: `${plainResume} ${lines([show(words)], "G", 300)}`,
      fonts: { G: font },
    });

    expect(findingOf(analysis, "garbled-text").evidence).toContain("of□ce");
  });

  test("is shown so that it can't change the text around it", async () => {
    const text = "\u202Eabc\u0001\u0002\u0003 \u202Ed\u0004\u0005\u0006 \u0001\u0002\u0003x";
    const { font, show } = fontReading(text);
    const analysis = await analysisOfRaw({
      content: `${plainResume} ${lines([show(text)], "G", 300)}`,
      fonts: { G: font },
    });

    const { evidence } = findingOf(analysis, "garbled-text");
    expect(evidence).toContain("abc□□□");
    expect(evidence).not.toMatch(/[\p{Cc}\p{Cf}]/u);
  });

  for (const [kind, text] of [
    ["French and Portuguese", "Élève à l’école « Ça été » SÃO PAULO, AÇÃO, Âge, “IRMÔ”"],
    ["Vietnamese and Polish", "Trường Đại học, Łódź, Kraków, Âu Cơ, Ñuñoa, Ðorđe"],
    ["Russian and Greek", "Опыт работы Руководитель склада, Εμπειρία"],
    ["Chinese and Japanese", "工作经验 仓库主管 経験 倉庫"],
    ["Arabic and Hebrew", "خبرة العمل ניסיון בעבודה"],
    ["Hindi and Thai", "कार्य अनुभव ประสบการณ์"],
    ["technical text", "C++, C#, .NET, a[i]={x|y}; ~/bin $PATH && https://example.com/~jo?a=1&b=%20#x"],
  ] as const) {
    test(`isn't ${kind}`, async () => {
      const { font, show } = fontReading(text);
      const analysis = await analysisOfRaw({
        content: `${plainResume} ${lines([show(text)], "G", 300)}`,
        fonts: { G: font },
      });

      expect(types(analysis)).toEqual([]);
    });
  }
});

test.describe("stray characters", () => {
  /** A resume with some signs in a font of their own before the contact details. */
  async function withSigns(signs: string[], name?: string) {
    const { font, show } = fontReading(signs.join(""), name);
    return analysisOfRaw({
      content: `${plainResume} BT ${signs
        .map((sign, i) => `/G 11 Tf 1 0 0 1 60 ${500 - 14 * i} Tm ${show(sign)} /F 11 Tf 1 0 0 1 80 ${500 - 14 * i} Tm (Detail ${i}) Tj`)
        .join("\n")} ET`,
      fonts: { G: font },
    });
  }

  test("are icons without a letter of their own", async () => {
    const analysis = await withSigns(["\uF095", "\uF0E0"]);

    expect(types(analysis)).toEqual(["stray-characters"]);
    const finding = findingOf(analysis, "stray-characters");
    expect(finding).toMatchObject({
      severity: "note",
      title: "Icons or symbols come out as stray characters",
      evidence: expect.stringContaining("“□” in “□ Detail 0” and “□” in “□ Detail 1”"),
      fix: expect.stringContaining("words"),
    });
    expectRegion(finding, { x: 60, y: 283, width: 10, height: 11 });
  });

  test("are letters that a font draws as signs", async () => {
    const analysis = await withSigns(["(", "*"], "Wingdings-Regular");

    expect(types(analysis)).toEqual(["stray-characters"]);
    expect(findingOf(analysis, "stray-characters").evidence).toContain(
      "“(” in “( Detail 0”",
    );
  });

  test("are listed once each, with how often they come", async () => {
    const { evidence } = findingOf(
      await withSigns(["\uF005", "\uF005", "\uF005"]),
      "stray-characters",
    );

    expect(evidence).toContain("“□” in “□ Detail 0” (3 times).");
  });

  test("can be ratings of full, half and empty stars", async () => {
    const analysis = await withSigns([
      "\uF005\uF005\uF005\uF089\uF006",
      "\uF005\uF005\uF089\uF006\uF006",
      "\uF005\uF005\uF005\uF005\uF006",
    ]);

    expect(types(analysis)).toEqual(["stray-characters"]);
  });

  test("can touch the words on both sides", async () => {
    const { font, show } = fontReading("\uF041", "FontAwesome");
    const row = (y: number) =>
      `BT /F 11 Tf 60 ${y} Td (Placeholder) Tj /G 11 Tf ${show("\uF041")} /F 11 Tf (Springfield) Tj ET`;
    const analysis = await analysisOfRaw({
      content: `${plainResume} ${row(400)} ${row(380)} ${row(360)}`,
      fonts: { G: font },
    });

    expect(types(analysis)).toEqual(["stray-characters"]);
  });

  test("become garbled text when there are many different ones", async () => {
    const signs = (count: number) =>
      Array.from({ length: count }, (_, i) => String.fromCharCode(0xf000 + i));

    expect(types(await withSigns(signs(15)))).toEqual(["stray-characters"]);
    expect(types(await withSigns(signs(16)))).toEqual(["garbled-text"]);
  });

  test("can be beside garbled text, but not the same", async () => {
    const words = "\uE001\uE002\uE003 \uE004\uE005\uE006 \uE007\uE008\uE009 \uE001";
    const garbled = fontReading(words);
    const icon = fontReading("\uF095");
    const analysis = await analysisOfRaw({
      content: `${plainResume} ${lines([garbled.show(words)], "G", 300)} ${lines([icon.show("\uF095")], "I", 200)}`,
      fonts: { G: garbled.font, I: icon.font },
    });

    expect(types(analysis)).toEqual(["garbled-text", "stray-characters"]);
    expect(findingOf(analysis, "stray-characters").evidence).toContain("has “□”.");
  });

  for (const [kind, signs] of [
    ["ordinary bullets", ["•", "·", "▪", "◦", "–", "o"]],
    ["bullets from Word", ["\uF0B7", "\uF0B7", "\uF0A7"]],
    ["arrows, ticks and stars", ["→", "➢", "✓", "★", "☆"]],
    ["emoji and common signs", ["📞", "✉", "📍", "©", "™", "€"]],
  ] as const) {
    test(`aren't ${kind}`, async () => {
      expect(types(await withSigns([...signs]))).toEqual([]);
    });
  }

  test("aren't signs that come out as themselves from a font of signs", async () => {
    expect(types(await withSigns(["●", "✆"], "ZapfDingbats"))).toEqual([]);
  });
});

test.describe("hidden text", () => {
  const KEYWORDS = "managed Kubernetes";
  /** A resume with some drawing instructions after it. */
  const beside = (content: string, more: object = {}) =>
    analysisOfRaw({ content: `${plainResume} ${content}`, ...more });
  const at = (x: number, y: number, text = KEYWORDS, size = 11) =>
    `BT /F ${size} Tf ${x} ${y} Td (${text}) Tj ET`;

  for (const [kind, content, reason] of [
    ["isn't drawn", `BT 3 Tr ET ${at(60, 300)}`, "isn’t drawn"],
    ["is white on white", `1 g ${at(60, 300)}`, "same colour"],
    ["is nearly white on white", `0.98 0.97 0.99 rg ${at(60, 300)}`, "same colour"],
    ["is black on black", `0 g 40 280 300 60 re f ${at(60, 300)}`, "same colour"],
    ["is outside what is shown", `q 0 0 612 200 re W n ${at(60, 300)} Q`, "isn’t drawn"],
    ["is behind a white box", `${at(60, 300)} 1 g 40 280 300 60 re f`, "is covered"],
    ["is one point high", at(60, 300, KEYWORDS, 1), "too small"],
    ["is made small", `q 0.1 0 0 0.1 0 0 cm ${at(600, 3000)} Q`, "too small"],
  ] as const) {
    test(`is found when it ${kind}`, async () => {
      const analysis = await beside(content);

      expect(types(analysis)).toEqual(["hidden-text"]);
      const finding = findingOf(analysis, "hidden-text");
      expect(finding).toMatchObject({ severity: "warning", location: { page: 1 } });
      expect(finding.evidence).toContain(`“${KEYWORDS}” on page 1`);
      expect(finding.evidence).toContain(reason);
      expect(finding.location?.region?.x).toBeCloseTo(60 / 612, 2);
      expect(finding.location?.region?.y).toBeCloseTo((792 - 309) / 792, 1);
    });
  }

  test("is found when it is transparent", async () => {
    const draw = (opacity: number) =>
      analysisOfDrawing((doc) => {
        drawResume(doc, {});
        doc.fillOpacity(opacity).text(KEYWORDS);
      });

    expect(types(await draw(0))).toEqual(["hidden-text"]);
    expect(types(await draw(0.5))).toEqual([]);
  });

  for (const [kind, content] of [
    ["white on a dark banner", `0.1 0.2 0.3 rg 40 280 300 60 re f 1 g ${at(60, 300)}`],
    ["white on a banner drawn as a path", `0 0 0.5 rg 40 280 m 340 280 l 340 340 l 40 340 l h f 1 g ${at(60, 300)}`],
    ["white on a round shape", `0 g 40 280 m 40 380 340 380 340 280 c h f 1 g ${at(60, 300)}`],
    ["white on a thick line", `60 w 40 300 m 400 300 l S 1 g ${at(60, 300)}`],
    ["white on a banner of thin strips", `0 g ${Array.from({ length: 60 }, (_, i) => `40 ${280 + i} 300 1 re f`).join(" ")} 1 g ${at(60, 300)}`],
    ["white on a banner of thin lines", `1 w ${Array.from({ length: 60 }, (_, i) => `40 ${280.5 + i} m 340 ${280.5 + i} l S`).join(" ")} 1 g ${at(60, 300)}`],
    ["drawn again on top of a box", `${at(60, 300)} 0.9 g 40 280 300 60 re f 0 g ${at(60, 300)}`],
    ["under a see-through box", `BT 1 Tr ET ${at(60, 300)} 0 g 40 280 300 60 re S`],
    ["white on a dark table with several cells", `0 g 40 280 100 60 re 140 280 200 60 re f 1 g ${at(60, 300)}`],
    ["light grey", `0.9 g ${at(60, 300)}`],
    ["white with a dark outline", `1 g BT 2 Tr ET ${at(60, 300)}`],
    ["small print", at(60, 300, KEYWORDS, 4)],
    ["a single leftover letter", `1 g ${at(60, 300, "x")}`],
    ["a raised number", `BT /F 11 Tf 60 300 Td (Top 5) Tj /F 5 Tf 5 Ts (th) Tj ET`],
    ["the shadow of text that is shown", `BT 3 Tr ET ${at(61, 299)} BT 0 Tr ET ${at(60, 300)}`],
    ["white drawn after a dark drawing was undone", `q 0 g Q 0 g 40 280 300 60 re f q 1 g ${at(60, 300)} Q`],
  ] as const) {
    test(`isn't ${kind}`, async () => {
      expect(types(await beside(content))).toEqual([]);
    });
  }

  test("is too small under 3 points", async () => {
    expect(types(await beside(at(60, 300, KEYWORDS, 2.9)))).toEqual(["hidden-text"]);
    expect(types(await beside(at(60, 300, KEYWORDS, 3.1)))).toEqual([]);
  });

  test("isn't reported on a picture or a gradient, which can be any colour", async () => {
    const analysis = await analysisOfDrawing((doc) => {
      drawResume(doc, {});
      doc.image(png(300, 50), 60, 400, { width: 300, height: 50 });
      const gradient = doc.linearGradient(60, 500, 360, 500);
      gradient.stop(0, "black").stop(1, "navy");
      doc.rect(60, 500, 300, 50).fill(gradient);
      doc.fillColor("white").text(KEYWORDS, 70, 420).text(KEYWORDS, 70, 520);
    });

    expect(types(analysis)).toEqual([]);
  });

  test("is only the hidden part of a line", async () => {
    const analysis = await beside(
      `BT /F 11 Tf 60 300 Td (Shown first, ) Tj 1 g (${KEYWORDS}) Tj 0 g ( then shown) Tj ET`,
    );

    expect(analysis.extractedText).toContain(`Shown first, ${KEYWORDS} then shown`);
    const finding = findingOf(analysis, "hidden-text");
    expect(finding.evidence).toContain(`“${KEYWORDS}” on page 1`);
    expectRegion(finding, { x: 124, y: 483, width: 105, height: 11 });
  });

  test("is found in drawings inside drawings, where they put it", async () => {
    const analysis = await beside("q 2 0 0 2 0 0 cm /A Do Q", {
      drawings: {
        A: { dictionary: "/Matrix [1 0 0 1 10 20]", stream: `q 0.5 0 0 0.5 0 0 cm /B Do Q ${at(20, 100, "Shown")}` },
        B: { dictionary: "/Matrix [1 0 0 1 40 160] /Group << /S /Transparency >>", stream: `1 g ${at(0, 100)}` },
      },
    });

    expect(types(analysis)).toEqual(["hidden-text"]);
    const finding = findingOf(analysis, "hidden-text");
    expect(finding.evidence).toContain(`“${KEYWORDS}”`);
    expect(finding.evidence).not.toContain("Shown");
    // From the inside out: 40 + 0 by 160 + 100, halved, moved by 10 and 20, doubled.
    expectRegion(finding, { x: 60, y: 792 - 300 - 9, width: 105, height: 11 });
  });

  test("has its place on a page that is turned", async () => {
    const analysis = await beside(`1 g ${at(60, 300)}`, { extra: "/Rotate 90" });

    const region = findingOf(analysis, "hidden-text").location?.region;
    // The left of the page becomes its top, and the bottom its left.
    expect(region?.y).toBeCloseTo(60 / 612, 2);
    expect(region?.x).toBeCloseTo(298 / 792, 2);
    expect(region?.height).toBeCloseTo(105 / 612, 2);
  });

  test("is one Finding for all places, and says what the Parsed Profile took", async () => {
    const analysis = await analysisOfDrawing((doc) => {
      drawResume(doc, { contact: ["Springfield, Illinois", "(555) 010-0199"], body: [] });
      doc.fillColor("white").text("jo@example.com").fillColor("black");
      for (const line of ["Experience", "Warehouse Lead, Example Goods, March 2019 to June 2023"]) {
        doc.text(line);
      }
      doc.addPage().fontSize(1).text(KEYWORDS);
    });

    expect(types(analysis)).toEqual(["hidden-text"]);
    const finding = findingOf(analysis, "hidden-text");
    expect(finding.location?.page).toBe(1);
    expect(finding.evidence).toBe(
      `“jo@example.com” on page 1 has the same colour as what is behind it. “${KEYWORDS}” on page 2 is too small to read. The Parsed Profile has “jo@example.com” only from there.`,
    );
  });
});

test.describe("large images", () => {
  const withImage = (x: number, y: number, width: number, height: number, image = scan) =>
    analysisOfDrawing((doc) => {
      drawResume(doc, {});
      doc.image(image, x, y, { width, height });
    });

  test("may contain text", async () => {
    const analysis = await withImage(60, 350, 490, 380);

    expect(types(analysis)).toEqual(["large-image"]);
    const finding = findingOf(analysis, "large-image");
    expect(finding).toMatchObject({
      severity: "warning",
      title: "Large image that may contain text",
      evidence: expect.stringMatching(/^An image covers about \d+% of page 1\./),
      fix: expect.stringContaining("type"),
    });
    expectRegion(finding, { x: 60, y: 350, width: 490, height: 380 });
  });

  for (const [kind, x, y, width, height] of [
    ["a portrait", 430, 40, 130, 170],
    ["a logo", 60, 500, 80, 80],
    ["a banner across the page", 0, 640, 612, 150],
    ["a narrow strip down the side", 520, 0, 92, 792],
  ] as const) {
    test(`aren't ${kind}`, async () => {
      expect(types(await withImage(x, y, width, height))).toEqual([]);
    });
  }

  test("aren't a stretched colour", async () => {
    expect(types(await withImage(60, 350, 490, 380, png(2, 2)))).toEqual([]);
  });

  test("aren't a background with text on it", async () => {
    const analysis = await analysisOfDrawing((doc) => {
      doc.image(scan, 0, 0, FULL_PAGE);
      drawResume(doc, { contact: ["Springfield, Illinois", "(555) 010-0199", "jo@example.com", "Reliable lead who has run busy warehouses and trained new starters for ten years."] });
    });

    expect(types(analysis)).toEqual([]);
  });

  test("can be cut into tiles, which count as one", async () => {
    const analysis = await analysisOfDrawing((doc) => {
      drawResume(doc, {});
      const tile = png(100, 100);
      for (let x = 0; x < 10; x++) {
        for (let y = 0; y < 8; y++) {
          doc.image(tile, 60 + 49 * x, 350 + 47.5 * y, { width: 49, height: 47.5 });
        }
      }
    });

    expect(types(analysis)).toEqual(["large-image"]);
    expectRegion(findingOf(analysis, "large-image"), { x: 60, y: 350, width: 490, height: 380 });
  });

  test("are listed with their pages when only some pages are scans", async () => {
    const analysis = await analysisOfDrawing((doc) => {
      drawResume(doc, {});
      for (let page = 2; page <= 3; page++) {
        doc.addPage().image(scan, 0, 0, FULL_PAGE);
      }
    });

    expect(types(analysis)).toEqual(["large-image"]);
    const finding = findingOf(analysis, "large-image");
    expect(finding.evidence).toContain("covers all of page 2. An image covers all of page 3.");
    expect(finding.location?.page).toBe(2);
  });

  test("with recognised text over them are one Finding, not hidden text", async () => {
    const analysis = await analysisOfDrawing((doc) => {
      doc.image(scan, 0, 0, FULL_PAGE);
      doc.addContent("3 Tr");
      drawResume(doc, {});
    });

    expect(analysis.parsedProfile.contact.email.status).toBe("found");
    expect(types(analysis)).toEqual(["large-image"]);
    expect(findingOf(analysis, "large-image")).toMatchObject({
      title: "Scanned page with added text",
      evidence: expect.stringContaining("all of page 1, with a layer of hidden text"),
      likelyCause: expect.stringContaining("guess"),
    });
  });

  test("can be drawn on top of the recognised text", async () => {
    const analysis = await analysisOfDrawing((doc) => {
      drawResume(doc, {
        body: ["Experience", "Warehouse Lead, Example Goods, March 2019 to June 2023", ..."Ran a team of twelve across two shifts/Trained twenty new starters in forklift safety/Cut picking mistakes by a third with a new system".split("/")],
      });
      doc.image(scan, 0, 0, FULL_PAGE);
    });

    expect(types(analysis)).toEqual(["large-image"]);
    expect(findingOf(analysis, "large-image").title).toBe("Scanned page with added text");
  });

  test("aren't a background that another page has text on", async () => {
    const analysis = await analysisOfDrawing((doc) => {
      doc.image(scan, 0, 0, FULL_PAGE);
      drawResume(doc, { contact: ["Springfield, Illinois", "(555) 010-0199", "jo@example.com", "Reliable lead who has run busy warehouses and trained new starters for ten years."] });
      doc.addPage().image(scan, 0, 0, FULL_PAGE);
      doc.text("References available on request", 60, 60);
    });

    expect(types(analysis)).toEqual([]);
  });

  test("don't have to be unpacked, however large they are", async () => {
    // It would take 3 GB.
    const analysis = await analysisOfDrawing((doc) => {
      drawResume(doc, {});
      const image = png(10, 10);
      image.writeUInt32BE(32_000, 16);
      image.writeUInt32BE(32_000, 20);
      doc.image(image, 60, 350, { width: 490, height: 380 });
    });

    expect(types(analysis)).toEqual(["large-image"]);
  });
});
