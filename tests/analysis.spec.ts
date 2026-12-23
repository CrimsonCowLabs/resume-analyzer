import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { analyse, type Analysis } from "../analysis";

const fixture = (name: string) => readFile(`tests/fixtures/${name}.pdf`);

/** Analyses a fixture that is expected to be accepted. */
async function analysisOf(name: string): Promise<Analysis> {
  const result = await analyse(await fixture(name));
  if (!result.ok) throw new Error(`${name} was rejected: ${result.rejection}`);
  return result.analysis;
}

test.describe("Analysis", () => {
  test("a clean resume has no Findings", async () => {
    const analysis = await analysisOf("clean-resume");

    expect(analysis.findings).toEqual([]);
    expect(analysis.extractedText).toContain(
      "Jo Sample\nSpringfield, Illinois | (555) 010-0199 | jo@example.com\nExperience\nWarehouse Lead\n",
    );
    expect(analysis.parsedProfile.contact).toEqual({
      name: { status: "found", value: "Jo Sample" },
      email: { status: "found", value: "jo@example.com" },
      phone: { status: "found", value: "(555) 010-0199" },
      location: { status: "found", value: "Springfield, Illinois" },
      links: [],
    });
    expect(analysis.pages).toEqual([{ width: 612, height: 792 }]);
  });

  test("the same PDF always gives the same Analysis", async () => {
    const first = await analysisOf("email-only-in-link");

    expect(await analysisOf("email-only-in-link")).toEqual(first);
    expect(first.rulesVersion).toBeGreaterThan(0);
    // It can be stored and read back without losing anything.
    expect(JSON.parse(JSON.stringify(first))).toEqual(first);
  });

  test("leaves the caller's bytes as they were", async () => {
    const bytes = new Uint8Array(await fixture("clean-resume"));
    const before = Buffer.from(bytes);
    await analyse(bytes);

    expect(before.equals(bytes)).toBe(true);
  });

  test("Extracted Text follows the PDF's internal order", async () => {
    const { extractedText } = await analysisOf("drawn-bottom-first");

    expect(extractedText).toBe("Skills: Scheduling\njo@example.com\nJo Sample");
  });

  test("Extracted Text covers every page, up to the limit of 10", async () => {
    const { extractedText, pages } = await analysisOf("ten-pages");

    expect(pages).toHaveLength(10);
    expect(extractedText.split("\n")).toEqual(
      Array.from({ length: 10 }, (_, i) => `Page ${i + 1}: jo@example.com`),
    );
  });

  test("reports that no email address was found", async () => {
    const { findings } = await analysisOf("no-email");

    expect(findings).toEqual([
      {
        type: "no-email",
        severity: "critical",
        title: "No email address found",
        evidence: expect.stringContaining("name@example.com"),
        likelyCause: expect.stringMatching(/\w/),
        fix: expect.stringMatching(/\w/),
      },
    ]);
  });

  test("points to an email address that is only behind a link", async () => {
    const { findings } = await analysisOf("email-only-in-link");

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      type: "no-email",
      severity: "critical",
      evidence: expect.stringContaining("jo@example.com"),
      likelyCause: expect.stringContaining("link"),
      location: { page: 1 },
    });
    // "Email me" is drawn 245 to 289 points across and 97 to 107 points down a
    // page of 612 by 792.
    const region = findings[0]?.location?.region;
    expect(region?.x).toBeCloseTo(245 / 612, 2);
    expect(region?.y).toBeCloseTo(97 / 792, 2);
    expect(region?.width).toBeCloseTo(44 / 612, 2);
    expect(region?.height).toBeCloseTo(10 / 792, 2);
  });

  test("gives locations as the page is displayed when it is rotated", async () => {
    const { findings, pages } = await analysisOf("email-only-in-link-rotated");

    expect(pages).toEqual([{ width: 792, height: 612 }]);
    // Turned clockwise, the top of the page becomes its right-hand side.
    const region = findings[0]?.location?.region;
    expect(region?.x).toBeCloseTo(1 - 107 / 792, 2);
    expect(region?.y).toBeCloseTo(245 / 612, 2);
    expect(region?.width).toBeCloseTo(10 / 792, 2);
    expect(region?.height).toBeCloseTo(44 / 612, 2);
  });

  for (const [name, rejection] of [
    ["not-a-pdf", "not-a-pdf"],
    ["damaged", "damaged"],
    ["password-protected", "password-protected"],
    ["eleven-pages", "too-many-pages"],
  ] as const) {
    test(`rejects ${name}.pdf as ${rejection}`, async () => {
      expect(await analyse(await fixture(name))).toEqual({
        ok: false,
        rejection,
      });
    });
  }

  test("rejects an empty file as not a PDF", async () => {
    expect(await analyse(new Uint8Array())).toEqual({
      ok: false,
      rejection: "not-a-pdf",
    });
  });
});
