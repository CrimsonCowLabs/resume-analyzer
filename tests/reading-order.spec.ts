import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { analyse, type Analysis } from "../analysis";
import { analysisOfDrawing } from "./support/draw-resume";
import { analysisOfRaw, fontReading } from "./support/raw-pdf";

/** Text at a place in points, measured from the top left corner of the page. */
type Placed = [text: string, x: number, y: number, size?: number];

/** Draws text in the order given, which becomes the internal order. */
const analysisOfText = (...pages: Placed[][]) =>
  analysisOfDrawing((doc) => {
    for (const [index, page] of pages.entries()) {
      if (index > 0) doc.addPage();
      for (const [text, x, y, size = 10] of page) {
        doc.fontSize(size).text(text, x, y, { lineBreak: false });
      }
    }
  });

/** Lines one below another. An empty one leaves a gap. */
const column = (x: number, top: number, lines: string[], leading = 14): Placed[] =>
  lines.flatMap((line, i): Placed[] => (line ? [[line, x, top + i * leading]] : []));

/** The same text, line by line across the page. */
const across = (placed: Placed[]) => [...placed].sort((a, b) => a[2] - b[2] || a[1] - b[1]);

const found = ({ findings }: Analysis) =>
  findings.filter(({ type }) => type === "reading-order");

const NAME: Placed[] = [
  ["Jo Sample", 60, 50, 24],
  ["Springfield, Illinois  |  (555) 010-0199  |  jo@example.com", 60, 80],
];

const WORK = [
  "Experience",
  "Warehouse Lead, Example Goods",
  "March 2019 to June 2023",
  "Ran a team of 12 across two shifts",
  "Trained 20 new starters in safety",
  "Stock Assistant, Sample Stores",
  "May 2016 to February 2019",
  "Counted stock for 4,000 products",
];
const SIDE = [
  "Education",
  "Diploma in Logistics",
  "Placeholder College",
  "2014 to 2016",
  "Skills",
  "Scheduling",
  "Forklift",
  "Stock control",
];
const LEFT = column(60, 120, WORK);
const RIGHT = column(380, 120, SIDE);

test.describe("reading order", () => {
  test("warns about columns that are stored one after the other", async () => {
    const analysis = await analysisOfText([...NAME, ...LEFT, ...RIGHT]);

    expect(analysis.findings).toEqual([
      {
        type: "reading-order",
        severity: "warning",
        title: "Columns may be mixed together by some parsers",
        evidence:
          "Page 1 has text in columns. The Extracted Text has “Experience”, then “Warehouse Lead, Example Goods”. Read straight across the page, it is “Experience Education”, then “Warehouse Lead, Example Goods Diploma in Logistics”.",
        likelyCause: expect.stringContaining("one column after the other"),
        fix: expect.stringContaining("one column"),
        location: { page: 1, region: expect.anything() },
      },
    ]);
    const { x, y, width, height } = analysis.findings[0]!.location!.region!;
    expect(x).toBeCloseTo(60 / 612, 2);
    expect(y).toBeCloseTo(120 / 792, 2);
    expect(x + width).toBeCloseTo(475 / 612, 1);
    expect(y + height).toBeCloseTo(229 / 792, 2);
    // Never changed to the order on the page.
    expect(analysis.extractedText).toContain(`${WORK.join("\n")}\n${SIDE.join("\n")}`);
  });

  test("leaves which column comes first to the resume", async () => {
    const analysis = await analysisOfText([
      ...NAME,
      ...column(300, 120, WORK),
      ...column(60, 120, SIDE),
    ]);

    expect(found(analysis)).toMatchObject([
      { title: "Columns may be mixed together by some parsers" },
    ]);
  });

  test("warns about columns that are stored straight across", async () => {
    const analysis = await analysisOfText([...NAME, ...across([...LEFT, ...RIGHT])]);

    expect(found(analysis)).toEqual([
      expect.objectContaining({
        severity: "warning",
        title: "Columns are mixed together",
        evidence:
          "Page 1 has text in columns. One column has “Experience”, then “Warehouse Lead, Example Goods”. The Extracted Text has “Experience”, then “Education”, then “Warehouse Lead, Example Goods”.",
        likelyCause: expect.stringContaining("line by line across"),
        location: { page: 1, region: expect.anything() },
      }),
    ]);
  });

  test("warns about columns that are stored in no order at all", async () => {
    const parts = [
      LEFT.slice(5),
      RIGHT.slice(4),
      LEFT.slice(0, 2),
      RIGHT.slice(0, 4),
      NAME,
      LEFT.slice(2, 5),
    ];
    const [finding, ...others] = found(await analysisOfText(parts.flat()));

    expect(others).toEqual([]);
    expect(finding).toMatchObject({
      severity: "warning",
      title: "Text is stored in a different order than it is shown",
      evidence: expect.stringMatching(
        /^On page 1, “.+” comes before “.+”\. In the Extracted Text it is the other way round: “.+” comes first, and “.+” later\.$/,
      ),
    });
  });

  test("warns about one column that is stored in another order", async () => {
    const lines = column(60, 100, [...WORK, ...SIDE]);
    const analysis = await analysisOfText([...lines.slice(8), ...NAME, ...lines.slice(0, 8)]);

    expect(found(analysis)).toMatchObject([
      {
        title: "Text is stored in a different order than it is shown",
        evidence:
          "On page 1, “Counted stock for 4,000 products” comes before “Education”. In the Extracted Text it is the other way round: “Education” comes first, and “Counted stock for 4,000 products” later.",
      },
    ]);
  });

  test("warns about a short resume that is drawn from the bottom up", async () => {
    const result = await analyse(await readFile("tests/fixtures/drawn-bottom-first.pdf"));

    expect(result.ok && found(result.analysis)).toMatchObject([
      { evidence: expect.stringContaining("“Jo Sample” comes before “jo@example.com”") },
    ]);
  });

  test.describe("in a table", () => {
    const TABLE = [
      ["Employer", "Title", "Dates"],
      ["Example Goods", "Warehouse Lead", "2019 to 2023"],
      ["Sample Stores", "Stock Assistant", "2016 to 2019"],
      ["Placeholder Depot", "Forklift Driver", "2014 to 2016"],
      ["Made-up Markets", "Shelf Stacker", "2012 to 2014"],
      ["Pretend Parcels", "Delivery Driver", "2010 to 2012"],
    ];
    const cells = TABLE.flatMap((row, i) =>
      row.map((text, j): Placed => [text, 60 + j * 170, 140 + i * 16]),
    );

    test("is right when it is stored row by row", async () => {
      const heading: Placed = ["Experience", 60, 120];

      expect(found(await analysisOfText([...NAME, heading, ...cells]))).toEqual([]);
    });

    test("is right when its cells have several lines", async () => {
      const rows = [0, 1, 2, 3].flatMap((i): Placed[] => [
        [`${2010 + i} to ${2011 + i}`, 60, 140 + i * 50],
        ...column(160, 140 + i * 50, [
          "Warehouse Lead who ran a team",
          "of twelve across two shifts and",
          "planned the weekly deliveries",
        ]),
        ...column(400, 140 + i * 50, ["Example Goods, a chain", "of shops in Illinois"]),
      ]);

      expect(found(await analysisOfText([...NAME, ["Experience", 60, 120], ...rows]))).toEqual([]);
    });

    test("separates what belongs together when it is stored by column", async () => {
      const byColumn = [0, 1, 2].flatMap((j) => cells.filter((_, i) => i % 3 === j));
      const analysis = await analysisOfText([...NAME, ["Experience", 60, 120], ...byColumn]);

      expect(found(analysis)).toMatchObject([
        {
          title: "Text that belongs side by side is read apart",
          evidence:
            "On page 1, “Employer” is beside “Title”. The Extracted Text has “Employer”, then “Example Goods”, and “Title” only later.",
          likelyCause: expect.stringContaining("table"),
        },
      ]);
    });
  });

  test("doesn't take dates beside a sidebar for part of it", async () => {
    const main = [0, 1, 2, 3].flatMap((i): Placed[] => [
      [`Warehouse Lead ${i}`, 50, 134 + i * 42],
      [`March ${2010 + i} to June ${2011 + i}`, 270, 134 + i * 42],
      ["Example Goods", 50, 148 + i * 42],
      ["Ran a team of 12", 50, 162 + i * 42],
    ]);
    const parts = [[["Experience", 50, 120] as Placed, ...main], column(420, 120, SIDE)];

    for (const order of [parts, [...parts].reverse()]) {
      expect(found(await analysisOfText([...NAME, ...order.flat()]))).toMatchObject([
        { title: "Columns may be mixed together by some parsers" },
      ]);
    }
  });

  test("reads three columns below a line that is as wide as two", async () => {
    const text = [
      "I led a team of twelve people",
      "across two shifts and planned",
      "the weekly deliveries with our",
      "suppliers and drivers.",
    ];
    const columns = ["Experience", "Education", "Volunteering"].map((heading, i) =>
      column(50 + i * 180, 120, [heading, ...text]),
    );

    expect(found(await analysisOfText([...NAME, ...columns.flat()]))).toMatchObject([
      { title: "Columns may be mixed together by some parsers" },
    ]);
    expect(found(await analysisOfText([...NAME, ...across(columns.flat())]))).toMatchObject([
      {
        title: "Columns are mixed together",
        evidence: expect.stringContaining("One column has “Experience”, then “I led a team"),
      },
    ]);
  });

  test("reads cards in rows of two, each stored in one go", async () => {
    const card = (name: string, x: number, y: number) =>
      column(x, y, [
        `Project ${name}`,
        "I led a team of twelve people",
        "across two shifts and planned",
        "the weekly deliveries with our",
        "suppliers and drivers.",
      ]);
    const cards = [
      ...card("Alpha", 60, 120),
      ...card("Beta", 320, 120),
      ...card("Gamma", 60, 220),
      ...card("Delta", 320, 220),
    ];

    expect(found(await analysisOfText([...NAME, ...cards]))).toMatchObject([
      { title: "Columns may be mixed together by some parsers" },
    ]);
  });

  test("counts a third column under a heading that parsers don't know", async () => {
    const columns = [
      ["Skills", "Python", "Go", "SQL", "Docker", "Linux", "Terraform"],
      ["Education", "Diploma in Logistics", "Placeholder College", "2010 to 2014"],
      ["My heroes", "Ada Example", "Kim Placeholder", "Sam Specimen", "Lee Sample"],
    ].flatMap((lines, i) => column(50 + i * 180, 120, lines));

    expect(found(await analysisOfText([...NAME, ...columns]))).toMatchObject([
      { title: "Columns may be mixed together by some parsers" },
    ]);
  });

  const sideBySide: [string, string[], string[]][] = [
    [
      "jobs",
      ["Warehouse Lead", "Example Goods", "2019 to 2023", "Ran a team of 12", "Trained starters"],
      ["Stock Assistant", "Sample Stores", "2016 to 2019", "Counted stock", "Planned deliveries"],
    ],
    [
      "sections with many dates",
      ["Education", "Diploma in Logistics", "2014 to 2016", "Certificate in Safety", "2013"],
      ["Certifications", "Forklift licence", "2018", "First aid at work", "2017"],
    ],
    [
      "people to ask",
      ["Kim Placeholder", "Manager, Example Goods", "kim@example.com", "(555) 010-0101"],
      ["Sam Example", "Owner, Sample Stores", "sam@example.com", "(555) 010-0102"],
    ],
    [
      "lists with a heading each",
      ["Skills", "Scheduling", "Forklift", "Stock control", "Spreadsheets"],
      ["Interests", "Hill walking", "Chess", "Photography", "Baking bread"],
    ],
  ];
  for (const [kind, left, right] of sideBySide) {
    test(`warns about ${kind} side by side that are stored straight across`, async () => {
      const text = [...column(60, 120, left), ...column(320, 120, right)];

      expect(found(await analysisOfText([...NAME, ...across(text)]))).toMatchObject([
        { title: "Columns are mixed together" },
      ]);
    });
  }

  test("shows the first page where text is out of order, and names the others", async () => {
    const tidy = [...NAME, ...column(60, 120, WORK)];
    const columns = [...LEFT, ...RIGHT];
    const analysis = await analysisOfText(tidy, columns, across(columns), tidy, columns);

    expect(found(analysis)).toMatchObject([
      {
        title: "Columns are mixed together",
        evidence: expect.stringMatching(/^Page 3 has .* Pages 2 and 5 are affected too\.$/),
        location: { page: 3 },
      },
    ]);
  });

  test("allows a header across the page and columns of uneven height", async () => {
    const analysis = await analysisOfText([
      ...NAME,
      ["Warehouse lead with ten years of experience in busy depots and shops, looking for more", 60, 96],
      ...column(60, 120, WORK),
      ...column(380, 127, [...SIDE, ...SIDE.slice(4), ...SIDE.slice(4)], 11),
    ]);

    expect(found(analysis)).toMatchObject([
      { title: "Columns may be mixed together by some parsers" },
    ]);
    expect(found(analysis)[0]!.location!.region!.y).toBeCloseTo(120 / 792, 2);
  });

  test("allows text across the page between and below columns", async () => {
    const analysis = await analysisOfText([
      ...NAME,
      ...LEFT,
      ...RIGHT,
      ["Other experience and training that is shown across the whole of the page, as this is", 60, 250],
      ...column(60, 280, WORK),
      ...column(380, 280, SIDE),
      ...column(60, 420, ["Volunteer at a food bank", "Speaks Spanish and French", "Has a clean driving licence"]),
    ]);

    expect(found(analysis)).toMatchObject([
      { title: "Columns may be mixed together by some parsers" },
    ]);
  });

  test("finds columns that have no headings, from sentences that go on", async () => {
    const left = [
      "I have led busy warehouse teams for",
      "ten years and enjoy training people who",
      "are new to the work and its many rules.",
      "I am now looking for a larger site.",
    ];
    const right = [
      "My last employer asked me to plan",
      "every delivery with three suppliers and",
      "count the stock each month with a team.",
      "We cut mistakes by a third.",
    ];
    const text = [...NAME, ...across([...column(60, 120, left), ...column(330, 120, right)])];

    expect(found(await analysisOfText(text))).toMatchObject([
      { title: "Columns are mixed together" },
    ]);
  });

  test("reads the page as it is displayed when it is turned", async () => {
    const turned = (placed: Placed[]) =>
      analysisOfDrawing((doc) => {
        // Drawn so that turning the page a quarter clockwise makes it level.
        Object.assign(doc.page.dictionary.data, { Rotate: 90 });
        doc.rotate(-90).translate(-792, 0);
        for (const [text, x, y, size = 10] of placed) {
          doc.fontSize(size).text(text, x, y, { lineBreak: false });
        }
      });
    const columns = await turned([...NAME, ...LEFT, ...RIGHT]);

    expect(columns.pages).toEqual([{ width: 792, height: 612 }]);
    expect(found(columns)).toMatchObject([
      { title: "Columns may be mixed together by some parsers" },
    ]);
    expect(found(columns)[0]!.location!.region!.y).toBeCloseTo(120 / 612, 2);
    expect(found(await turned([...NAME, ...LEFT]))).toEqual([]);
  });

  test("reads right-to-left text without changing its order", async () => {
    const letters = "אבגדהוזחטיכלמנסעפצקרשת";
    const word = (i: number) => [0, 1, 2, 3, 4].map((j) => letters[(i * 5 + j * 3) % 22]).join("");
    const { font, show } = fontReading(`${letters} `);
    const draw = (order: number[][]) =>
      analysisOfRaw({
        fonts: { H: font },
        content: order
          .map(([side, line]) => {
            const text = [0, 1, 2, 3].map((k) => word(side! * 40 + line! * 4 + k)).join(" ");
            return `BT /H 10 Tf ${side ? 60 : 340} ${700 - line! * 14} Td ${show(text)} ET`;
          })
          .join("\n"),
      });
    const oneColumn = Array.from({ length: 10 }, (_, line) => [0, line]);
    const upsideDown = [...oneColumn].reverse();

    expect(found(await draw(oneColumn))).toEqual([]);
    expect(found(await draw(upsideDown))).toHaveLength(1);
  });

  test("shows quoted text so that it can't change the text around it", async () => {
    const { font, show } = fontReading("Jo Sample\u202e\u0007Lead");
    const line = (text: string, y: number) => `BT /B 11 Tf 60 ${y} Td ${show(text)} ET`;
    const analysis = await analysisOfRaw({
      fonts: { B: font },
      content: [
        line("Lead a \u202eSample Job\u0007", 500),
        line("Lead Lead Lead", 600),
        line("Jo Sample", 700),
      ].join("\n"),
    });

    const [finding] = found(analysis);
    expect(finding!.evidence).toMatch(/^[^\p{Cc}\p{Cf}]+$/u);
  });

  const clean: [string, Placed[]][] = [
    ["one column", column(60, 120, [...WORK, ...SIDE])],
    [
      "dates and places at the right-hand side",
      [0, 1, 2, 3, 4].flatMap((i): Placed[] => [
        [`Warehouse Lead ${i}`, 60, 120 + i * 45],
        [`March ${2010 + i} to June ${2011 + i}`, 440, 120.8 + i * 45],
        ["Example Goods", 60, 134 + i * 45],
        ["Springfield, Illinois", 450, 134 + i * 45],
        ["Ran a team of 12 across two shifts", 60, 148 + i * 45],
      ]),
    ],
    [
      "dates at the right-hand side that are drawn before their jobs",
      [0, 1, 2, 3, 4].flatMap((i): Placed[] => [
        [`March ${2010 + i} to June ${2011 + i}`, 440, 120 + i * 30],
        [`Warehouse Lead ${i}`, 60, 120 + i * 30],
        ["Ran a team of 12 across two shifts", 60, 134 + i * 30],
      ]),
    ],
    [
      "dates on the left and headings above the text",
      [
        ["Experience", 180, 120],
        ...[0, 1, 2, 3].flatMap((i): Placed[] => [
          [`${2010 + i} to ${2011 + i}`, 60, 140 + i * 30],
          ["Warehouse Lead, Example Goods", 180, 140 + i * 30],
          ["Ran a team of 12 across two shifts", 180, 154 + i * 30],
        ]),
        ["Skills", 180, 270],
        ["Scheduling, Forklift", 180, 284],
      ],
    ],
    [
      "headings to the left of their text",
      [
        ["Experience", 60, 120],
        ...column(200, 120, WORK.slice(1)),
        ["Education", 60, 240],
        ...column(200, 240, SIDE.slice(1, 4)),
        ["Skills", 60, 300],
        ["Scheduling, Forklift", 200, 300],
      ],
    ],
    ...([2, 3] as const).map((columns): [string, Placed[]] => [
      `skills in ${columns} columns, stored one after the other`,
      [
        ...column(60, 120, WORK),
        ["Skills", 60, 250],
        ...Array.from({ length: columns }, (_, i) =>
          column(60 + i * 160, 266, ["Scheduling", "Forklift", "Stock control", "Spreadsheets", "Team leadership"]),
        ).flat(),
      ],
    ]),
    [
      "a header and a footer that are drawn first",
      [
        ["Jo Sample, page 1 of 1", 60, 750],
        ["Updated in December by the author", 60, 762],
        ["References are available on request", 60, 774],
        ...column(60, 120, [...WORK, ...SIDE]),
      ],
    ],
    [
      "a header that is drawn last",
      [...column(60, 120, [...WORK, ...SIDE]), ["Resume of Jo Sample", 60, 20]],
    ],
    ["a page number that is drawn first", [["1", 300, 760], ...column(60, 120, WORK)]],
    [
      "raised letters",
      column(60, 120, WORK).flatMap(([text, x, y]): Placed[] => [
        [text, x, y],
        ["th", 300, y - 2, 6],
        ["of its kind", 312, y],
      ]),
    ],
    [
      "bullets that are drawn after all the text",
      [...column(60, 120, WORK), ...column(48, 120, WORK.map(() => "\u2022"))],
    ],
    [
      "uneven baselines",
      column(60, 120, WORK).flatMap(([text, x, y], i): Placed[] => [
        [text, x, y + (i % 2)],
        ["and more", 300, y - (i % 3)],
      ]),
    ],
    [
      "a sidebar of only a few words",
      [...LEFT, ...column(440, 120, ["Skills", "Forklift", "Stock", "Teams"])],
    ],
    [
      "ways to get in touch beside a name",
      [
        ...column(60, 90, ["Warehouse lead", "Springfield, Illinois", "Open to travel"]),
        ...column(400, 92, ["(555) 010-0199", "jo@example.com", "example.com/jo-sample"]),
        ...column(60, 160, WORK),
      ],
    ],
  ];
  for (const [kind, placed] of clean) {
    test(`says nothing about ${kind}`, async () => {
      expect(found(await analysisOfText([...NAME, ...placed]))).toEqual([]);
    });
  }

  test("says nothing about text at an angle or text that nobody can see", async () => {
    const analysis = await analysisOfDrawing((doc) => {
      doc.fontSize(10).fillColor("white");
      for (const [text, x, y] of [...column(60, 500, WORK), ...column(60, 300, SIDE)]) {
        doc.text(text, x, y, { lineBreak: false });
      }
      doc.fillColor("black").save().rotate(-90).translate(-700, 0);
      for (const [text, x, y] of column(60, 20, [...WORK, ...SIDE], 12).reverse()) {
        doc.text(text, x, y, { lineBreak: false });
      }
      doc.restore();
      for (const [text, x, y, size = 10] of [...NAME, ...column(300, 120, WORK)]) {
        doc.fontSize(size).text(text, x, y, { lineBreak: false });
      }
    });

    expect(found(analysis)).toEqual([]);
  });

  test("says nothing about lines that are drawn word by word", async () => {
    const words = column(60, 120, WORK).flatMap(([text, x, y]) => {
      let at = x;
      return text.split(" ").map((word): Placed => {
        const placed: Placed = [word, at, y];
        at += word.length * 5.6 + 4;
        return placed;
      });
    });

    expect(found(await analysisOfText([...NAME, ...words]))).toEqual([]);
  });

  test("warns once enough dates are stored away from their jobs", async () => {
    const resume = (jobs: number) => {
      const rows = Array.from({ length: jobs }, (_, i) => i);
      return analysisOfText([
        ...NAME,
        ["Experience", 60, 110],
        ...rows.flatMap((i): Placed[] => [
          [`Warehouse Lead, Example Goods ${i}`, 60, 130 + i * 40],
          ["Ran a team of 12 across two shifts", 60, 144 + i * 40],
        ]),
        ...rows.map((i): Placed => [`March ${2010 + i} to June ${2011 + i}`, 440, 130 + i * 40]),
      ]);
    };

    expect(found(await resume(2))).toEqual([]);
    expect(found(await resume(5))).toMatchObject([
      { title: "Text that belongs side by side is read apart" },
    ]);
  });
});
