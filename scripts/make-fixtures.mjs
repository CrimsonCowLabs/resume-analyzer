// Draws the synthetic resumes used by the Sample Analysis and the tests. Every
// person, employer and address in them is made up. The PDFs are committed, so
// run this only after changing it: `npm run fixtures`.
import { mkdirSync, writeFileSync } from "node:fs";
import PDFDocument from "pdfkit";

const INK = "#16211f";
const ACCENT = "#0b5c4a";
const MARGIN = 60;

/** Collects a PDF drawn by `draw`, the same bytes each time unless encrypted. */
function pdf(draw, options = {}) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "LETTER",
      margin: MARGIN,
      info: { Title: "Synthetic resume", CreationDate: new Date(0) },
      ...options,
    });
    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    draw(doc);
    doc.end();
  });
}

function heading(doc, text) {
  doc.moveDown(1.1);
  doc.font("Helvetica-Bold").fontSize(13).fillColor(ACCENT).text(text);
  const y = doc.y + 2;
  doc
    .moveTo(MARGIN, y)
    .lineTo(doc.page.width - MARGIN, y)
    .lineWidth(0.75)
    .stroke(ACCENT);
  doc.y = y + 8;
}

function job(doc, title, employer, dates, duties) {
  doc.font("Helvetica-Bold").fontSize(11).fillColor(INK).text(title);
  doc.font("Helvetica").fontSize(10.5).text(`${employer}, ${dates}`);
  doc.moveDown(0.25);
  doc.list(duties, { bulletRadius: 1.6, textIndent: 12, lineGap: 2 });
  doc.moveDown(0.7);
}

/** `contact` draws the contact line, starting from the current position. */
function resume(contact) {
  return (doc) => {
    doc.font("Helvetica-Bold").fontSize(26).fillColor(INK).text("Jo Sample");
    doc.moveDown(0.2).font("Helvetica").fontSize(10.5);
    contact(doc);

    heading(doc, "Experience");
    job(doc, "Warehouse Lead", "Example Goods", "March 2019 to June 2023", [
      "Ran a team of 12 across two shifts",
      "Cut picking mistakes by a third with a new labelling system",
      "Trained 20 new starters in forklift safety",
    ]);
    job(doc, "Stock Assistant", "Sample Stores", "May 2016 to February 2019", [
      "Counted and recorded stock for 4,000 products",
      "Planned weekly deliveries with three suppliers",
    ]);

    heading(doc, "Education");
    doc.font("Helvetica-Bold").fontSize(11).fillColor(INK);
    doc.text("Diploma in Logistics");
    doc.font("Helvetica").fontSize(10.5);
    doc.text("Placeholder College, 2014 to 2016");

    heading(doc, "Skills");
    doc.font("Helvetica").fontSize(10.5).fillColor(INK);
    doc.text("Scheduling, Forklift, Stock control, Spreadsheets");
  };
}

const PHONE = "(555) 010-0199";
const PLACE = "Springfield, Illinois";

const written = resume((doc) =>
  doc.text(`${PLACE}  |  ${PHONE}  |  jo@example.com`),
);
const missing = resume((doc) => doc.text(`${PLACE}  |  ${PHONE}`));
const linked = resume((doc) => {
  doc.text(`${PLACE}  |  ${PHONE}  |  `, { continued: true });
  doc.fillColor(ACCENT).text("Email me", {
    link: "mailto:jo@example.com",
    underline: true,
  });
});

const pages = (count) => (doc) => {
  for (let page = 1; page <= count; page++) {
    if (page > 1) doc.addPage();
    doc.fontSize(12).text(`Page ${page}: jo@example.com`);
  }
};

const clean = await pdf(written);
const fixtures = {
  "public/fixtures/sample-resume.pdf": await pdf(linked),
  "public/fixtures/sample-resume-fixed.pdf": clean,
  "tests/fixtures/clean-resume.pdf": clean,
  "tests/fixtures/no-email.pdf": await pdf(missing),
  "tests/fixtures/email-only-in-link.pdf": await pdf(linked),
  // The same page, but one that viewers turn a quarter turn clockwise.
  "tests/fixtures/email-only-in-link-rotated.pdf": await pdf((doc) => {
    linked(doc);
    doc.page.dictionary.data.Rotate = 90;
  }),
  // Drawn bottom to top, so its internal order is not its visual order.
  "tests/fixtures/drawn-bottom-first.pdf": await pdf((doc) => {
    doc.fontSize(12);
    doc.text("Skills: Scheduling", MARGIN, 300);
    doc.text("jo@example.com", MARGIN, 200);
    doc.text("Jo Sample", MARGIN, 100);
  }),
  "tests/fixtures/ten-pages.pdf": await pdf(pages(10)),
  "tests/fixtures/eleven-pages.pdf": await pdf(pages(11)),
  "tests/fixtures/password-protected.pdf": await pdf(written, {
    userPassword: "synthetic",
    pdfVersion: "1.7",
  }),
  "tests/fixtures/damaged.pdf": clean.subarray(0, 400),
  "tests/fixtures/not-a-pdf.pdf": Buffer.from(
    "Jo Sample\njo@example.com\nThis is a text file with the wrong name.\n",
  ),
};

mkdirSync("public/fixtures", { recursive: true });
mkdirSync("tests/fixtures", { recursive: true });
for (const [file, bytes] of Object.entries(fixtures)) {
  writeFileSync(file, bytes);
}
