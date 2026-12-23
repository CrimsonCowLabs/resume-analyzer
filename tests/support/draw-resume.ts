import PDFDocument from "pdfkit";
import { analyse, type Analysis } from "../../analysis";

type Doc = InstanceType<typeof PDFDocument>;

/** Draws a synthetic PDF, for tests that need many small variations of one. */
export function drawPdf(draw: (doc: Doc) => void): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "LETTER", margin: 60 });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    draw(doc.fontSize(11));
    doc.end();
  });
}

type Parts = { name?: string; contact?: string[]; body?: string[] };

const BODY = [
  "Experience",
  "Warehouse Lead, Example Goods, March 2019 to June 2023",
  "Stock Assistant, Sample Stores, 05.2016 - 02.2019",
];

/** Draws a resume with some parts changed: a name, contact lines and a body. */
export function drawResume(
  doc: Doc,
  {
    name = "Jo Sample",
    contact = ["Springfield, Illinois", "(555) 010-0199", "jo@example.com"],
    body = BODY,
  }: Parts,
) {
  if (name) doc.fontSize(24).text(name).fontSize(11);
  for (const line of [...contact, ...body]) doc.text(line);
}

export async function analysisOfDrawing(
  draw: (doc: Doc) => void,
): Promise<Analysis> {
  const result = await analyse(await drawPdf(draw));
  if (!result.ok) throw new Error(`Rejected: ${result.rejection}`);
  return result.analysis;
}

export const analysisWith = (parts: Parts) =>
  analysisOfDrawing((doc) => drawResume(doc, parts));
