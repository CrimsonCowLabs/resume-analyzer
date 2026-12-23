import type { Page } from "@playwright/test";
import { BASE_PATH, expect, test } from "./support/test";

const SAMPLE = `${BASE_PATH}/sample`;

/** Waits until the PDF is drawn, and counts how many of its pixels are dark. */
async function darkPixels(page: Page) {
  await expect(page.getByText("Loading the PDF")).toBeHidden();
  return page
    .getByRole("img", { name: "Page 1 of 1" })
    .evaluate((canvas: HTMLCanvasElement) => {
      const { width, height } = canvas;
      const pixels = canvas
        .getContext("2d")!
        .getImageData(0, 0, width, height).data;
      let dark = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i]! < 100 && pixels[i + 3]! > 200) dark++;
      }
      return dark;
    });
}

test.describe("Sample Analysis", { tag: "@image" }, () => {
  test("is linked from the landing page", async ({ page }) => {
    await page.goto(BASE_PATH);
    await page.getByRole("link", { name: "See a Sample Analysis" }).click();

    await expect(page).toHaveURL(SAMPLE);
    await expect(
      page.getByRole("heading", { level: 1, name: "Sample Analysis" }),
    ).toBeVisible();
  });

  test("shows the PDF, drawn in a worker", async ({ page }) => {
    const worker = page.waitForEvent("worker");
    await page.goto(SAMPLE);

    expect((await worker).url()).toContain(`${BASE_PATH}/pdfjs/`);
    expect(await darkPixels(page)).toBeGreaterThan(5_000);
  });

  test("opens on Findings, with evidence, cause and fix", async ({ page }) => {
    await page.goto(SAMPLE);

    await expect(
      page.getByRole("tab", { name: "Findings", selected: true }),
    ).toBeVisible();
    const finding = page.getByRole("tabpanel").getByRole("listitem");
    await expect(finding).toHaveCount(1);
    for (const text of ["Critical", "Evidence", "Likely cause", "Fix"]) {
      await expect(finding.getByText(text, { exact: true })).toBeVisible();
    }
    await expect(
      finding.getByRole("heading", { name: "No email address found" }),
    ).toBeVisible();
  });

  test("highlights a Finding in the PDF", async ({ page }) => {
    await page.goto(SAMPLE);
    await darkPixels(page);
    const show = page.getByRole("button", { name: /Highlight in the PDF/ });
    await expect(page.getByTestId("highlight")).toHaveCount(0);
    await show.click();

    await expect(show).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByText("Highlighted on page 1: No email address found"),
    ).toBeVisible();
    // "Email me" is drawn 245 to 289 points across and 97 to 107 points down a
    // page of 612 by 792.
    const paper = (await page
      .getByRole("img", { name: "Page 1 of 1" })
      .boundingBox())!;
    const mark = (await page.getByTestId("highlight").boundingBox())!;
    const centre = {
      x: (mark.x + mark.width / 2 - paper.x) / paper.width,
      y: (mark.y + mark.height / 2 - paper.y) / paper.height,
    };
    expect(centre.x).toBeCloseTo(267 / 612, 2);
    expect(centre.y).toBeCloseTo(102 / 792, 2);

    await show.click();
    await expect(page.getByTestId("highlight")).toHaveCount(0);
  });

  test("shows contact details in the Parsed Profile", async ({ page }) => {
    // Fits the smallest phones too.
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(SAMPLE);
    await page.getByRole("tab", { name: "Parsed Profile" }).click();

    const panel = page.getByRole("region", { name: "Contact details" });
    await expect(panel).toBeVisible();
    await expect(panel.getByRole("term")).toHaveText([
      "Name",
      "Email",
      "Phone",
      "Location",
      "Links",
    ]);
    await expect(panel.getByRole("definition")).toHaveText([
      "Found Jo Sample",
      "Missing",
      "Found (555) 010-0199",
      "Found Springfield, Illinois",
      "Missing",
    ]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
  });

  test("shows work, education and skills in the Parsed Profile", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(SAMPLE);
    await page.getByRole("tab", { name: "Parsed Profile" }).click();

    const work = page.getByRole("region", { name: "Work" });
    await expect(work.getByRole("heading", { level: 3 })).toHaveText([
      "Job 1 of 2",
      "Job 2 of 2",
    ]);
    await expect(work.getByRole("definition")).toHaveText([
      "Found Warehouse Lead",
      "Found Example Goods",
      "Found March 2019",
      "Found June 2023",
      /^Found Ran a team of 12 .* forklift safety$/s,
      "Found Stock Assistant",
      "Found Sample Stores",
      "Found May 2016",
      "Found February 2019",
      /^Found Counted and recorded .* three suppliers$/s,
    ]);
    await expect(
      page.getByRole("region", { name: "Education" }).getByRole("definition"),
    ).toHaveText([
      "Found Placeholder College",
      "Found Diploma in Logistics",
      "Found 2014 to 2016",
    ]);
    await expect(
      page.getByRole("region", { name: "Skills" }).getByRole("listitem"),
    ).toHaveText([
      "Found Scheduling",
      "Found Forklift",
      "Found Stock control",
      "Found Spreadsheets",
    ]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
  });

  test("copies the Extracted Text", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto(SAMPLE);
    await page.getByRole("tab", { name: "Extracted Text" }).click();
    await expect(
      page.getByText("Springfield, Illinois | (555) 010-0199 | Email me"),
    ).toBeVisible();
    await page.getByRole("button", { name: "Copy text" }).click();

    await expect(page.getByText("Copied")).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toMatch(/^Jo Sample\nSpringfield, .*Spreadsheets$/s);
  });

  test("selects the Extracted Text when the browser won't copy it", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      navigator.clipboard.writeText = () => Promise.reject(new Error("no"));
    });
    await page.goto(SAMPLE);
    await page.getByRole("tab", { name: "Extracted Text" }).click();
    await page.getByRole("button", { name: "Copy text" }).click();

    await expect(page.getByText("Couldn’t copy")).toBeVisible();
    const selected = await page.evaluate(() => getSelection()?.toString());
    expect(selected).toMatch(/^Jo Sample\nSpringfield, .*Spreadsheets$/s);
  });

  test("works with only a keyboard", async ({ page }) => {
    await page.goto(SAMPLE);
    await darkPixels(page);
    const findings = page.getByRole("tab", { name: "Findings" });
    const text = page.getByRole("tab", { name: "Extracted Text" });
    await page.getByRole("link", { name: "Back to the home page" }).focus();

    await page.keyboard.press("Tab");
    await expect(findings).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(text).toBeFocused();
    await expect(
      page.getByRole("tabpanel", { name: "Extracted Text" }),
    ).toBeVisible();
    await page.keyboard.press("ArrowRight");
    await expect(
      page.getByRole("tab", { name: "Parsed Profile" }),
    ).toBeFocused();
    await expect(
      page.getByRole("tabpanel", { name: "Parsed Profile" }),
    ).toBeVisible();
    await page.keyboard.press("ArrowRight");
    await expect(findings).toBeFocused();

    // Browser shortcuts that include an arrow key are left alone.
    await page.keyboard.press("Control+ArrowRight");
    await expect(findings).toBeFocused();

    await page.keyboard.press("Tab");
    await expect(page.getByRole("tabpanel", { name: "Findings" })).toBeFocused();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("highlight")).toBeVisible();
  });

  test("says clearly when there are no Findings", async ({ page }) => {
    await page.goto(SAMPLE);
    await page.getByRole("link", { name: /with its problem fixed/ }).click();

    await expect(
      page.getByRole("heading", { name: "No problems found" }),
    ).toBeVisible();
    await expect(page.getByRole("tab", { name: "Findings (0)" })).toBeVisible();
    expect(await darkPixels(page)).toBeGreaterThan(5_000);
  });

  test("offers the PDF on its own when it can't be drawn", async ({ page }) => {
    await page.route("**/fixtures/*.pdf", (route) => route.abort());
    await page.goto(SAMPLE);

    await expect(
      page.getByRole("link", { name: "Open it on its own" }),
    ).toHaveAttribute("href", `${BASE_PATH}/fixtures/sample-resume.pdf`);
    await expect(
      page.getByRole("heading", { name: "No email address found" }),
    ).toBeVisible();
  });

  test("sits beside the PDF on a wide screen", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(SAMPLE);

    const analysis = (await page.getByRole("tabpanel").boundingBox())!;
    const pdf = (await page
      .getByRole("region", { name: "Original PDF" })
      .boundingBox())!;
    expect(pdf.x).toBeGreaterThanOrEqual(analysis.x + analysis.width);
    expect(pdf.y).toBeLessThan(analysis.y + analysis.height);
  });

  test("stacks on a phone and leads back from the PDF", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(SAMPLE);
    await darkPixels(page);

    const analysis = (await page.getByRole("tabpanel").boundingBox())!;
    const pdf = (await page
      .getByRole("region", { name: "Original PDF" })
      .boundingBox())!;
    expect(pdf.y).toBeGreaterThanOrEqual(analysis.y + analysis.height);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);

    const show = page.getByRole("button", { name: /Highlight in the PDF/ });
    await show.click();
    await expect(page.getByTestId("highlight")).toBeInViewport();
    await page.getByRole("button", { name: "Back to the Finding" }).click();
    await expect(show).toBeFocused();
    await expect(show).toBeInViewport();
  });
});
