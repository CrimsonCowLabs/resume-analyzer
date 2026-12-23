import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";
import { BASE_PATH } from "./test";

export const fixture = (name: string) => `tests/fixtures/${name}.pdf`;

type File = Parameters<ReturnType<Page["getByLabel"]>["setInputFiles"]>[0];

/** Chooses a file on the upload page, which must be open, and sends it. */
export async function upload(page: Page, file: File) {
  await page.getByLabel("Your resume as a PDF").setInputFiles(file);
  await page.getByRole("button", { name: "Upload and analyse" }).click();
}

export async function expectResume(page: Page, text: string) {
  await expect(
    page.getByRole("heading", { name: "Your Resume", exact: true }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Extracted Text" }).click();
  await expect(page.getByRole("tabpanel")).toContainText(text);
}

/** Sends a PDF without the upload page, as whoever is signed in on `page`. */
export async function post(
  page: Page,
  origin: string,
  body = readFileSync(fixture("clean-resume")),
  headers: Record<string, string> = { origin },
) {
  const response = await page.request.post(
    `${origin}${BASE_PATH}/resume/upload`,
    { data: body, headers },
  );
  return { status: response.status(), text: await response.text() };
}
