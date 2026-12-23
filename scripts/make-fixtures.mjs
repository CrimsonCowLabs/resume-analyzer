// Draws the synthetic resumes used by the Sample Analysis and the tests. Every
// person, employer and address in them is made up. The PDFs are committed, so
// run this only after changing it: `npm run fixtures`.
import { mkdirSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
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
function resume(contact, name = "Jo Sample") {
  return (doc) => {
    doc.fillColor(INK);
    if (name) doc.font("Helvetica-Bold").fontSize(26).text(name).moveDown(0.2);
    doc.font("Helvetica").fontSize(10.5);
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

const website = (doc) =>
  doc.fillColor(ACCENT).text("My website", {
    link: "https://example.com/jo-sample",
    underline: true,
  });

/** Draws a line in the top margin, then goes back to where the page starts. */
function inTopMargin(doc, text) {
  const { top } = doc.page.margins;
  doc.page.margins.top = 0;
  doc.font("Helvetica").fontSize(10).fillColor(INK).text(text, MARGIN, 20);
  doc.page.margins.top = top;
  doc.x = MARGIN;
  doc.y = top;
}

const pages = (count) => (doc) => {
  for (let page = 1; page <= count; page++) {
    if (page > 1) doc.addPage();
    doc.fontSize(12).text(`Page ${page}: jo@example.com`);
  }
};

/** Writes a PDF from its raw objects, numbered from 1. The first page is 3. */
function rawPdf(contents, resources, ...others) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 5 0 R /Resources << /Font << /F 4 0 R >> ${resources} >> >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    contents,
    ...others,
  ];
  const pages = objects.flatMap((object, index) =>
    object.startsWith("<< /Type /Page /") ? [`${index + 1} 0 R`] : [],
  );
  objects[1] = `<< /Type /Pages /Kids [${pages.join(" ")}] /Count ${pages.length} >>`;
  let file = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = file.length;
    file += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(offset).padStart(10, "0")} 00000 n \n`;
  });
  const size = objects.length + 1;
  file += `xref\n0 ${size}\n0000000000 65535 f \n${offsets.join("")}`;
  file += `trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${file.lastIndexOf("xref\n")}\n%%EOF\n`;
  return Buffer.from(file, "latin1");
}

/** A stream compressed `times` over. */
function compressed(data, times = 1, dictionary = "") {
  let bytes = Buffer.from(data);
  for (let time = 0; time < times; time++) {
    bytes = deflateSync(bytes, { level: 9 });
  }
  const filters = "/FlateDecode ".repeat(times);
  return `<< ${dictionary} /Filter [${filters}] /Length ${bytes.length} >>\nstream\n${bytes.toString("latin1")}\nendstream`;
}

/** A few kilobytes that unpack to 700 MB, more memory than an analysis gets. */
const crashesParser = () =>
  rawPdf(
    compressed(
      Buffer.concat([
        Buffer.from("BT /F 12 Tf (jo@example.com) Tj ET\n"),
        Buffer.alloc(700_000_000, " "),
      ]),
      2,
    ),
    "",
  );

/**
 * Its second page unpacks to 300 MB. With Node.js 24, PDF.js can't get that much
 * in an analysis, but carries on and leaves out the page's text.
 */
function losesSecondPage() {
  const text = "BT /F 12 Tf (jo@example.com) Tj ET\n";
  return rawPdf(
    compressed("BT /F 12 Tf (Jo Sample) Tj ET\n"),
    "",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 7 0 R /Resources << /Font << /F 4 0 R >> >> >>",
    compressed(
      Buffer.concat([Buffer.from(text), Buffer.alloc(300_000_000, " ")]),
      2,
    ),
  );
}

/** Drawings that each draw the next one 10 times, 12 deep, which would take years. */
function stallsParser() {
  const depth = 12;
  const first = 6;
  const drawings = Array.from({ length: depth }, (_, level) => {
    const isLast = level === depth - 1;
    const next = isLast ? "" : `/XObject << /X ${first + level + 1} 0 R >>`;
    return compressed(
      isLast
        ? `BT /F 12 Tf (.) Tj ${"() Tj ".repeat(20_000)} ET\n`
        : "/X Do\n".repeat(10),
      1,
      `/Type /XObject /Subtype /Form /BBox [0 0 612 792] /Resources << /Font << /F 4 0 R >> ${next} >>`,
    );
  });
  return rawPdf(compressed("/X Do\n"), `/XObject << /X ${first} 0 R >>`, ...drawings);
}

const clean = await pdf(written);
const fixtures = {
  "public/fixtures/sample-resume.pdf": await pdf(linked),
  "public/fixtures/sample-resume-fixed.pdf": clean,
  "tests/fixtures/clean-resume.pdf": clean,
  "tests/fixtures/no-email.pdf": await pdf(missing),
  "tests/fixtures/email-only-in-link.pdf": await pdf(linked),
  "tests/fixtures/no-phone.pdf": await pdf(
    resume((doc) => doc.text(`${PLACE}  |  jo@example.com`)),
  ),
  "tests/fixtures/no-name.pdf": await pdf(
    resume((doc) => doc.text(`${PLACE}  |  ${PHONE}  |  jo@example.com`), ""),
  ),
  "tests/fixtures/link-not-written-out.pdf": await pdf(
    resume((doc) => {
      doc.text(`${PLACE}  |  ${PHONE}  |  jo@example.com`);
      website(doc);
    }),
  ),
  "tests/fixtures/contact-in-margin.pdf": await pdf((doc) => {
    inTopMargin(doc, `${PHONE}  |  jo@example.com`);
    resume((doc) => doc.text(PLACE))(doc);
  }),
  // Everything that can be wrong with contact details, at every severity.
  "tests/fixtures/several-problems.pdf": await pdf((doc) => {
    inTopMargin(doc, PLACE);
    resume(website, "")(doc);
  }),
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
  "tests/fixtures/crashes-parser.pdf": crashesParser(),
  "tests/fixtures/loses-second-page.pdf": losesSecondPage(),
  "tests/fixtures/stalls-parser.pdf": stallsParser(),
  "tests/fixtures/not-a-pdf.pdf": Buffer.from(
    "Jo Sample\njo@example.com\nThis is a text file with the wrong name.\n",
  ),
};

mkdirSync("public/fixtures", { recursive: true });
mkdirSync("tests/fixtures", { recursive: true });
for (const [file, bytes] of Object.entries(fixtures)) {
  writeFileSync(file, bytes);
}
