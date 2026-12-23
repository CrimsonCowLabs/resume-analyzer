import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { analyse, type Analysis, type FindingType } from "../analysis";
import {
  analysisOfDrawing,
  analysisWith,
  drawResume,
} from "./support/draw-resume";

async function analysisOf(name: string): Promise<Analysis> {
  const result = await analyse(await readFile(`tests/fixtures/${name}.pdf`));
  if (!result.ok) throw new Error(`${name} was rejected: ${result.rejection}`);
  return result.analysis;
}

const types = ({ findings }: Analysis) => findings.map(({ type }) => type);

const findingOf = ({ findings }: Analysis, type: FindingType) =>
  findings.find((finding) => finding.type === type);

const found = (value: string) => ({ status: "found", value });
const uncertain = (value: string) => ({
  status: "uncertain",
  value,
  reason: expect.stringMatching(/\w.*\.$/),
});
const missing = { status: "missing" };

const explained = {
  evidence: expect.stringMatching(/\w/),
  likelyCause: expect.stringMatching(/\w/),
  fix: expect.stringMatching(/\w/),
};

test.describe("contact details in the Parsed Profile", () => {
  test("a clean resume has them all, and no Findings", async () => {
    const analysis = await analysisWith({
      contact: [
        "Springfield, Illinois | (555) 010-0199 | jo@example.com",
        "linkedin.com/in/example-jo-sample | josample.example.com",
      ],
    });

    expect(analysis.parsedProfile.contact).toEqual({
      name: found("Jo Sample"),
      email: found("jo@example.com"),
      phone: found("(555) 010-0199"),
      location: found("Springfield, Illinois"),
      links: [
        found("linkedin.com/in/example-jo-sample"),
        found("josample.example.com"),
      ],
    });
    expect(analysis.findings).toEqual([]);
  });

  test("a PDF without text has none of them", async () => {
    const analysis = await analysisOfDrawing((doc) =>
      doc.rect(100, 100, 50, 50).fill(),
    );

    expect(analysis.parsedProfile.contact).toEqual({
      name: missing,
      email: missing,
      phone: missing,
      location: missing,
      links: [],
    });
  });
});

test.describe("email", () => {
  for (const line of [
    "jo @example.com",
    "jo@ example.com",
    "jo@example .com",
    "jo [at] example [dot] com",
    "jo@example.comPhone",
    "jo@example.com5550100199",
    "555-010-0199jo@example.com",
    "jo@example.comlinkedin.com/in/example-jo",
    "j o@example.com",
    "jo@exam ple.com",
  ]) {
    test(`is uncertain when written as "${line}"`, async () => {
      const analysis = await analysisWith({
        contact: ["Springfield, Illinois | (555) 010-0199", line],
      });

      expect(analysis.parsedProfile.contact.email.status).toBe("uncertain");
      expect(types(analysis)).toEqual(["no-email"]);
      const finding = findingOf(analysis, "no-email");
      expect(finding).toMatchObject({
        severity: "critical",
        title: "Email address may not be recognised",
        location: { page: 1, region: { x: expect.any(Number) } },
        ...explained,
      });
      const { email } = analysis.parsedProfile.contact;
      if (email.status !== "uncertain") throw new Error("not uncertain");
      expect(finding?.evidence).toContain(email.value);
      expect(finding?.evidence).toContain(email.reason);
      // Links and phones aren't made out of what is left of it.
      expect(analysis.parsedProfile.contact.links).toEqual([]);
    });
  }

  for (const lines of [
    ["jo.", "sample@example.com"],
    ["jo@example.co", "m"],
  ]) {
    test(`is uncertain when ${lines.join(" and ")} are on two lines`, async () => {
      const { parsedProfile } = await analysisWith({ contact: lines });

      expect(parsedProfile.contact.email.status).toBe("uncertain");
    });
  }

  test("and phone are uncertain when only a reference has them", async () => {
    const analysis = await analysisWith({
      contact: ["Springfield, Illinois"],
      body: ["Skills", "Forklift", "References", "Sam Example", "sam@example.com", "555-010-0142"],
    });

    expect(analysis.parsedProfile.contact).toMatchObject({
      email: uncertain("sam@example.com"),
      phone: uncertain("555-010-0142"),
    });
    expect(types(analysis)).toEqual(["no-email", "no-phone"]);
  });

  test("an ordinary @ is not an email address", async () => {
    const { parsedProfile } = await analysisWith({
      contact: ["(555) 010-0199", "@josample"],
    });

    expect(parsedProfile.contact.email).toEqual(missing);
  });

  for (const name of [
    "clean-resume",
    "no-email",
    "email-only-in-link",
    "ten-pages",
    "drawn-bottom-first",
    "contact-in-margin",
    "several-problems",
  ]) {
    test(`agrees with its Finding in ${name}.pdf`, async () => {
      const analysis = await analysisOf(name);

      expect(types(analysis).includes("no-email")).toBe(
        analysis.parsedProfile.contact.email.status !== "found",
      );
    });
  }
});

test.describe("phone", () => {
  for (const [line, value] of [
    ["(555) 010-0199"],
    ["(555)010-0199"],
    ["555-010-0199"],
    ["555.010.0199"],
    ["555 010 0199"],
    ["555\u2013010\u20130199"],
    ["+1 555 010 0199"],
    ["+1 (555) 010-0199"],
    ["1-555-010-0199"],
    ["+15550100199"],
    ["5550100199"],
    ["555-010-0199 x12"],
    ["(555) 010-0199 ext. 1234"],
    ["+44 7700 900123"],
    ["+44 (0)20 7946 0018"],
    ["020 7946 0018"],
    ["07700 900123"],
    ["07700900123"],
    ["01632 960 001"],
    ["+61 491 570 006"],
    ["+33 1 99 00 12 34"],
    ["01 99 00 12 34"],
    ["Tel: 612 345 678", "612 345 678"],
    ["612 345 678"],
    ["98765 43210"],
    ["030/901820"],
    ["Phone number: 555-010-0199", "555-010-0199"],
    ["Springfield, IL 62701 555-010-0199", "555-010-0199"],
    ["(555) 010-0199 / (555) 010-0142", "(555) 010-0199"],
    ["Fax: 555-010-0142 | Phone: 555-010-0199", "555-010-0199"],
  ] as [string, string?][]) {
    test(`finds "${line}"`, async () => {
      const analysis = await analysisWith({
        contact: ["jo@example.com", line],
      });

      expect(analysis.parsedProfile.contact.phone).toEqual(
        found(value ?? line),
      );
      expect(analysis.findings).toEqual([]);
    });
  }

  for (const line of [
    "2019 - 2023",
    "2019-2023, 2012-2016",
    "01/02/2019 - 03/04/2023",
    "01.02.2019 - 03.04.2023",
    "05.2016 - 02.2019",
    "05-2016 02-2019",
    "2019-05-01 2020-06-01",
    "Mobile 2019-2023",
    "Springfield, IL 62701-1234",
    "Member ID: 5550100199",
    "Licence no. 0123 456 7890",
    "ISBN 978-0-306-40615-7",
    "Order 1234567890123",
    "Fax: 555-010-0142",
    "Case 123-456-7890",
    "012015 - 032019",
    "Raised $1,250,000 from 10,000 people",
    "0 1 2 3 4 5 6 7 8 9 10",
    "github.com/example/5550100199",
  ]) {
    test(`doesn't take "${line}" for one`, async () => {
      const analysis = await analysisWith({
        contact: ["jo@example.com", line],
        body: ["Experience", "Warehouse Lead, Example Goods, 2016 to 2019", "Interests", line],
      });

      expect(analysis.parsedProfile.contact.phone).toEqual(missing);
      expect(types(analysis)).toEqual(["no-phone"]);
    });
  }

  test("is uncertain without an area code", async () => {
    const analysis = await analysisWith({
      contact: ["jo@example.com", "Phone: 555-0199"],
    });

    expect(analysis.parsedProfile.contact.phone).toEqual(uncertain("555-0199"));
    expect(findingOf(analysis, "no-phone")).toMatchObject({
      severity: "warning",
      title: "Phone number may not be recognised",
      evidence: expect.stringContaining("555-0199"),
      location: { page: 1 },
    });
  });

  test("is uncertain when it is bare digits far from the contact details", async () => {
    const { parsedProfile } = await analysisWith({
      contact: ["jo@example.com"],
      body: ["Experience", "Warehouse Lead", "Sample Stores", "5550100199"],
    });

    expect(parsedProfile.contact.phone).toEqual(uncertain("5550100199"));
  });

  test("reports that there is none", async () => {
    const analysis = await analysisOf("no-phone");

    expect(analysis.parsedProfile.contact.phone).toEqual(missing);
    expect(analysis.findings).toEqual([
      {
        type: "no-phone",
        severity: "warning",
        title: "No phone number found",
        ...explained,
      },
    ]);
  });

  test("points to one that is only behind a link, and reports it once", async () => {
    const analysis = await analysisOfDrawing((doc) => {
      drawResume(doc, { contact: ["jo@example.com"] });
      doc.text("Call me", { link: "tel:+15550100199" });
    });

    expect(types(analysis)).toEqual(["no-phone"]);
    expect(analysis.findings[0]).toMatchObject({
      evidence: expect.stringContaining("+15550100199"),
      location: { page: 1, region: { width: expect.any(Number) } },
    });
  });
});

test.describe("name", () => {
  for (const name of [
    "Jo Sample",
    "JO SAMPLE",
    "José Muñoz-Pérez",
    "Siobhán O'Example",
    "Siobhán O\u2019Example",
    "Ludwig van der Sample",
    "Jo A. Sample",
    "J. R. Sample Jr.",
    "Dr. Jo Sample",
  ]) {
    test(`finds "${name}"`, async () => {
      const analysis = await analysisWith({ name });

      expect(analysis.parsedProfile.contact.name).toEqual(found(name));
      expect(analysis.findings).toEqual([]);
    });
  }

  for (const [line, name] of [
    ["Jo Sample, PhD, PMP", "Jo Sample"],
    ["Jo Sample, MD", "Jo Sample"],
    ["Jo Sample MBA", "Jo Sample"],
    ["Resume - Jo Sample", "Jo Sample"],
    ["Name: Jo Sample", "Jo Sample"],
    ["Jo Sample | Warehouse Lead", "Jo Sample"],
    ["Jo Sample Resume", "Jo Sample"],
    ["Jo Sample (she/her)", "Jo Sample"],
  ] as const) {
    test(`finds only the name in "${line}"`, async () => {
      const { parsedProfile } = await analysisWith({ name: line });

      expect(parsedProfile.contact.name).toEqual(found(name));
      expect(parsedProfile.contact.location).toEqual(
        found("Springfield, Illinois"),
      );
    });
  }

  for (const title of ["Resume", "RÉSUMÉ", "Curriculum Vitae", "CV"]) {
    test(`skips the title "${title}"`, async () => {
      const { parsedProfile } = await analysisWith({
        name: title,
        contact: ["Jo Sample", "(555) 010-0199", "jo@example.com"],
      });

      expect(parsedProfile.contact.name).toEqual(found("Jo Sample"));
    });
  }

  test("finds a large one below the contact details", async () => {
    const { parsedProfile } = await analysisOfDrawing((doc) => {
      doc.text("(555) 010-0199 | jo@example.com");
      drawResume(doc, { contact: [] });
    });

    expect(parsedProfile.contact.name).toEqual(found("Jo Sample"));
  });

  for (const name of ["Jo", "jo sample", "J o S a m p l e", "Sample, Jo"]) {
    test(`is uncertain when written as "${name}"`, async () => {
      const analysis = await analysisWith({ name });

      expect(analysis.parsedProfile.contact.name).toEqual(uncertain(name));
      expect(types(analysis)).toEqual(["no-name"]);
      expect(analysis.findings[0]).toMatchObject({
        severity: "warning",
        title: "Name may not be recognised",
        evidence: expect.stringContaining(name),
        location: { page: 1 },
      });
    });
  }

  test("prefers a large one to a job title above it", async () => {
    const { parsedProfile } = await analysisOfDrawing((doc) => {
      doc.text("Forklift Virtuoso");
      drawResume(doc, {});
    });

    expect(parsedProfile.contact.name).toEqual(found("Jo Sample"));
  });

  test("finds one that is drawn in two pieces", async () => {
    const { parsedProfile } = await analysisOfDrawing((doc) => {
      doc.text("jo@example.com").fontSize(24);
      doc.text("Jo ", { continued: true }).font("Helvetica-Bold").text("Sample");
      drawResume(doc.font("Helvetica").fontSize(11), { name: "" });
    });

    expect(parsedProfile.contact.name).toEqual(found("Jo Sample"));
  });

  test("is uncertain when the text reaches it late", async () => {
    const { parsedProfile } = await analysisOfDrawing((doc) => {
      doc.text("Skills", 60, 300).text("Forklift").text("jo@example.com");
      doc.fontSize(24).text("Jo Sample", 60, 60);
    });

    expect(parsedProfile.contact.name).toEqual(uncertain("Jo Sample"));
  });

  test("reports that there is none", async () => {
    const analysis = await analysisOf("no-name");

    expect(analysis.parsedProfile.contact.name).toEqual(missing);
    expect(analysis.findings).toEqual([
      {
        type: "no-name",
        severity: "warning",
        title: "No name found",
        ...explained,
        evidence: expect.stringContaining("Springfield, Illinois"),
        location: { page: 1, region: expect.anything() },
      },
    ]);
  });

  for (const line of ["Warehouse Lead", "Nurse Practitioner", "Professional Summary", "Unit 12"]) {
    test(`doesn't take "${line}" for one`, async () => {
      const { parsedProfile } = await analysisWith({ name: line });

      expect(parsedProfile.contact.name).toEqual(missing);
    });
  }
});

test.describe("location", () => {
  for (const [line, value] of [
    ["Springfield, IL"],
    ["Springfield, IL 62701"],
    ["Springfield IL 62701"],
    ["Springfield IL"],
    ["Washington, D.C."],
    ["12 Example Street, Springfield, IL 62701", "Springfield, IL 62701"],
    ["Springfield, Illinois, United States"],
    ["Toronto, ON M5V 0A1"],
    ["London, UK"],
    ["Leeds LS1 4AB"],
    ["Stoke-on-Trent, England"],
    ["São Paulo, Brazil"],
    ["Location: Lyon, France", "Lyon, France"],
    ["(555) 010-0142 Springfield, Illinois", "Springfield, Illinois"],
  ] as [string, string?][]) {
    test(`finds "${line}"`, async () => {
      const { parsedProfile } = await analysisWith({
        contact: ["(555) 010-0199", "jo@example.com", line],
      });

      expect(parsedProfile.contact.location).toEqual(found(value ?? line));
    });
  }

  test("is uncertain when only a label shows that it is one", async () => {
    const { parsedProfile } = await analysisWith({
      contact: ["jo@example.com", "Location: Sampletown"],
    });

    expect(parsedProfile.contact.location).toEqual(uncertain("Sampletown"));
  });

  test("is missing when only an employer has one", async () => {
    const analysis = await analysisWith({
      contact: ["(555) 010-0199", "jo@example.com"],
      body: ["Reliable, Friendly", "Experience", "Lead", "Springfield, IL", "2016 - 2019"],
    });

    expect(analysis.parsedProfile.contact.location).toEqual(missing);
    // The spec has no Finding for this, because many people leave it out.
    expect(analysis.findings).toEqual([]);
  });
});

test("a school's location isn't the User's", async () => {
  const { parsedProfile } = await analysisWith({
    contact: ["jo@example.com"],
    body: ["Education", "Placeholder College, Springfield, IL"],
  });

  expect(parsedProfile.contact.location).toEqual(missing);
});

test.describe("links", () => {
  for (const [line, ...values] of [
    ["https://www.linkedin.com/in/example-jo", "https://www.linkedin.com/in/example-jo"],
    ["LinkedIn: linkedin.com/in/example-jo", "linkedin.com/in/example-jo"],
    ["github.com/example-jo, https://example.com/jo.", "github.com/example-jo", "https://example.com/jo"],
    ["www.example.com | example.org", "www.example.com", "example.org"],
    ["Portfolio (https://example.com/work)", "https://example.com/work"],
    ["https://example.com and again https://example.com", "https://example.com"],
  ] as const) {
    test(`finds those in "${line}"`, async () => {
      const analysis = await analysisWith({
        contact: ["(555) 010-0199 | jo@example.com", line],
      });

      expect(analysis.parsedProfile.contact.links).toEqual(values.map(found));
      expect(analysis.findings).toEqual([]);
    });
  }

  test("leaves out email domains, technologies and employers", async () => {
    const { parsedProfile } = await analysisWith({
      contact: ["(555) 010-0199 | jo.sample@mail.example.com"],
      body: [
        "Skills",
        "Node.js/React, ASP.NET, Socket.io, CI/CD, e.g. B.Sc",
        "Experience",
        "Moved example.com to new servers",
      ],
    });

    expect(parsedProfile.contact.links).toEqual([]);
  });

  test("are uncertain when a line break cuts them off", async () => {
    const { parsedProfile } = await analysisWith({
      contact: [
        "(555) 010-0199 | jo@example.com",
        "linkedin.com/in/example-",
        "jo-sample",
      ],
    });

    expect(parsedProfile.contact.links).toEqual([
      uncertain("linkedin.com/in/example-"),
    ]);
  });
});

test.describe("a link whose address isn't written out", () => {
  test("is reported where it is", async () => {
    const analysis = await analysisOf("link-not-written-out");

    // It isn't in the text, so a Generic ATS wouldn't record it.
    expect(analysis.parsedProfile.contact.links).toEqual([]);
    expect(analysis.findings).toEqual([
      {
        type: "link-not-written-out",
        severity: "note",
        title: "Link address is not written out",
        ...explained,
        evidence: expect.stringContaining("https://example.com/jo-sample"),
        location: { page: 1, region: expect.anything() },
      },
    ]);
    // "My website" starts at the left margin of 60 points.
    expect(analysis.findings[0]?.location?.region?.x).toBeCloseTo(60 / 612, 2);
  });

  const withLinks = (...links: [text: string, url: string][]) =>
    analysisOfDrawing((doc) => {
      drawResume(doc, {});
      for (const [text, link] of links) doc.text(text, { link });
    });

  test("isn't reported when it is written another way", async () => {
    const analysis = await withLinks(
      ["linkedin.com/in/example-jo", "https://www.LinkedIn.com/in/example-jo/"],
      ["example.org/jo", "https://example.org/jo?utm_source=share&utm_medium=x"],
      ["jo@example.com", "mailto:jo@example.com?subject=Hello"],
      ["+1 555 010 0199", "tel:5550100199"],
      ["+44 (0)20 7946 0018", "tel:+442079460018"],
    );

    expect(analysis.findings).toEqual([]);
  });

  test("isn't hidden by an email address at the same domain", async () => {
    const analysis = await withLinks(["Website", "https://example.com"]);

    expect(types(analysis)).toEqual(["link-not-written-out"]);
  });

  test("is reported when only a longer address is written", async () => {
    const analysis = await withLinks(
      ["github.com/example-jo", "https://github.com/example"],
    );

    expect(types(analysis)).toEqual(["link-not-written-out"]);
  });

  test("is reported once for each address", async () => {
    const analysis = await withLinks(
      ["Website", "https://example.org"],
      ["Website", "https://www.example.org/"],
      ["Code", "https://example.org/code"],
      ["Write to me", "mailto:other@example.com"],
    );

    expect(types(analysis)).toEqual(Array(3).fill("link-not-written-out"));
  });

  test("isn't reported as well as a missing email address", async () => {
    expect(types(await analysisOf("email-only-in-link"))).toEqual(["no-email"]);
  });
});

test.describe("contact details in the page margin", () => {
  test("are reported together, where they are", async () => {
    const analysis = await analysisOf("contact-in-margin");

    expect(analysis.parsedProfile.contact.email).toEqual(
      found("jo@example.com"),
    );
    expect(analysis.findings).toEqual([
      {
        type: "contact-in-margin",
        severity: "note",
        title: "Contact details are in the page margin",
        ...explained,
        evidence: expect.stringMatching(
          /jo@example\.com.*\(555\) 010-0199.*top margin of page 1/,
        ),
        location: { page: 1, region: expect.anything() },
      },
    ]);
    // The line is drawn from 60 points across and 20 points down.
    const region = analysis.findings[0]?.location?.region;
    expect(region?.x).toBeCloseTo(60 / 612, 2);
    expect(region!.y + region!.height / 2).toBeCloseTo(25 / 792, 2);
  });

  const atTop = (y: number) =>
    analysisOfDrawing((doc) => {
      doc.page.margins = { top: 0, bottom: 0, left: 60, right: 60 };
      doc.fontSize(10).text("jo@example.com", 60, y);
      doc.y = 80;
      drawResume(doc, { contact: ["(555) 010-0199"] });
    });

  // Text 10 points high is drawn from about 1 to 9 points below where it starts.
  test("don't include text that starts at a half-inch margin", async () => {
    expect((await atTop(36)).findings).toEqual([]);
    expect((await atTop(29)).findings).toEqual([]);
  });

  test("include text that is wholly in the outer half inch", async () => {
    for (const y of [25, 765]) {
      expect(types(await atTop(y))).toEqual(["contact-in-margin"]);
    }
  });

  test("don't include text that ends at a half-inch bottom margin", async () => {
    expect((await atTop(792 - 36 - 10)).findings).toEqual([]);
  });

  test("don't count when they are in the body too", async () => {
    const analysis = await analysisOfDrawing((doc) => {
      doc.page.margins = { top: 0, bottom: 0, left: 60, right: 60 };
      doc.text("Jo Sample, jo@example.com", 60, 10);
      doc.y = 80;
      drawResume(doc, {});
    });

    expect(analysis.findings).toEqual([]);
  });

  const header = (y: number, body: boolean) =>
    analysisOfDrawing((doc) => {
      doc.markContent("Artifact", { type: "Pagination" });
      doc.fontSize(10).text("(555) 010-0199 | jo@example.com", 60, y);
      if (body) doc.endMarkedContent();
      drawResume(doc, { contact: [] });
    });

  test("include a real page header, even below half an inch", async () => {
    expect(types(await header(50, true))).toEqual(["contact-in-margin"]);
    // Not at the top or bottom, so not a header or footer.
    expect(types(await header(300, true))).toEqual([]);
    // When everything has the mark, it says nothing.
    expect(types(await header(50, false))).toEqual([]);
  });
});

test("Findings are ranked by severity", async () => {
  const analysis = await analysisOf("several-problems");

  expect(analysis.findings.map(({ severity, type }) => [severity, type])).toEqual(
    [
      ["critical", "no-email"],
      ["warning", "no-name"],
      ["warning", "no-phone"],
      ["note", "link-not-written-out"],
      ["note", "contact-in-margin"],
    ],
  );
});

test("long runs of awkward text don't make an analysis slow", async () => {
  const awkward = [
    "a@".repeat(3000),
    "a.".repeat(3000),
    "1 ".repeat(3000),
    "+1".repeat(3000),
    "0-".repeat(3000),
    "Aa ".repeat(2000),
    "https://".repeat(800),
    "a.com ".repeat(16_000),
    "Ab,".repeat(40_000),
  ];
  const started = performance.now();
  await analysisOfDrawing((doc) => {
    for (const line of [...awkward, awkward.join(" ")]) {
      doc.text(line, { lineBreak: false }).moveDown();
    }
  });

  expect(performance.now() - started).toBeLessThan(5000);
});
