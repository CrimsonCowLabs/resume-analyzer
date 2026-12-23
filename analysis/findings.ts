import { EMAIL, phoneDigits, writtenContacts } from "./contact.ts";
import { locate, occurrences, toLocation, union } from "./locate.ts";
import type { ParsedPdf, TextRun } from "./read-pdf.ts";
import { readingOrder } from "./reading-order.ts";
import { readSections } from "./sections.ts";
import { hiddenText, largeImage, noReadableText, oddText } from "./unreadable.ts";
import { readWork } from "./work.ts";
import type {
  Finding,
  Job,
  Location,
  ParsedProfile,
  Severity,
} from "./types.ts";

/** Uses the Parsed Profile where it can, so that the two always agree. */
type Rule = (pdf: ParsedPdf, profile: ParsedProfile) => Finding[];

const rules: Rule[] = [
  noName,
  noEmail,
  noPhone,
  noSectionHeading,
  jobDates,
  linkNotWrittenOut,
  contactInMargin,
  readingOrder,
  hiddenText,
  largeImage,
];

/**
 * Those that look for English words, or for a name as English resumes write it.
 * They would blame a resume in another language for what we can't read.
 */
const needEnglish = new Set<Rule>([noName, noSectionHeading, jobDates]);

/**
 * Those that report something they couldn't find, or quote the text to show its
 * order. In text that is garbled throughout they would only repeat that, with the
 * wrong cause, or show nothing that anyone can read.
 */
const needReadable = new Set<Rule>([
  noName,
  noEmail,
  noPhone,
  noSectionHeading,
  jobDates,
  linkNotWrittenOut,
  readingOrder,
]);

const rank: Record<Severity, number> = { critical: 0, warning: 1, note: 2 };

/** Runs every rule and returns what they found, most severe first. */
export function findProblems(
  pdf: ParsedPdf,
  profile: ParsedProfile,
  seemsEnglish: boolean,
): Finding[] {
  // Everything else would follow from this.
  const noText = noReadableText(pdf, profile);
  if (noText.length > 0) return noText;

  const odd = oddText(pdf);
  return rules
    .filter((rule) => seemsEnglish || !needEnglish.has(rule))
    .filter((rule) => !odd.isThroughout || !needReadable.has(rule))
    .flatMap((rule) => rule(pdf, profile))
    .concat(odd.findings)
    .sort((a, b) => rank[a.severity] - rank[b.severity]);
}

function noName(pdf: ParsedPdf, { contact: { name } }: ParsedProfile): Finding[] {
  if (name.status === "found") return [];

  const finding = { type: "no-name", severity: "warning" } as const;
  if (name.status === "uncertain") {
    return [
      {
        ...finding,
        title: "Name may not be recognised",
        evidence: `The Extracted Text has “${name.value}”. ${name.reason}`,
        likelyCause:
          "Parsers expect a first and last name as the first thing in the text. The way yours is written or placed makes it hard to recognise.",
        fix: "Put your full name on a line of its own at the top of the first page, such as Jo Sample.",
        location: locate(pdf, name.value),
      },
    ];
  }
  // Without any text, only that is reported.
  const first = pdf.runs[0]!;
  return [
    {
      ...finding,
      title: "No name found",
      evidence: `The text starts with “${shorten(pdf.text.slice(first.start, first.end))}”, and nothing near it has the form of a person’s name.`,
      likelyCause:
        "Your name is missing, is part of a picture, or comes after other text in the PDF’s internal order.",
      fix: "Type your full name as ordinary text on a line of its own at the top of the first page, then export the PDF again.",
      location: { page: first.page, region: first.region },
    },
  ];
}

function noEmail(
  pdf: ParsedPdf,
  { contact: { email } }: ParsedProfile,
): Finding[] {
  if (email.status === "found") return [];

  const finding = { type: "no-email", severity: "critical" } as const;
  if (email.status === "uncertain") {
    return [
      {
        ...finding,
        title: "Email address may not be recognised",
        evidence: `The Extracted Text has “${email.value}”. ${email.reason}`,
        likelyCause:
          "The address was typed or placed this way, or the PDF stores its letters with gaps or without a space after them. Parsers look for an unbroken address among your contact details.",
        fix: "Type your own address near the top of the first page without any spaces in it, such as name@example.com, and leave a space or a new line on each side.",
        location: locate(pdf, email.value),
      },
    ];
  }

  const title = "No email address found";
  const linked = findLink(pdf, readMailto);
  if (linked) {
    return [
      {
        ...finding,
        title,
        evidence: `A link on page ${linked.location.page} opens an email to ${linked.target}, but that address isn’t in the Extracted Text.`,
        likelyCause:
          "The address is stored only in a link behind a word or an icon. Many parsers read the text on the page and skip where links go.",
        fix: "Write the address out in full where the link is, such as name@example.com. It can still be a link.",
        location: linked.location,
      },
    ];
  }
  return [
    {
      ...finding,
      title,
      evidence:
        "Nothing in the Extracted Text has the form of an email address, such as name@example.com.",
      likelyCause:
        "The address is missing, is part of a picture, or is written in a way that parsers don’t recognise.",
      fix: "Type your full email address as ordinary text near the top of the first page, then export the PDF again.",
    },
  ];
}

function noPhone(
  pdf: ParsedPdf,
  { contact: { phone } }: ParsedProfile,
): Finding[] {
  if (phone.status === "found") return [];

  const finding = { type: "no-phone", severity: "warning" } as const;
  if (phone.status === "uncertain") {
    return [
      {
        ...finding,
        title: "Phone number may not be recognised",
        evidence: `The Extracted Text has “${phone.value}”. ${phone.reason}`,
        likelyCause:
          "The number is written or placed in a way that makes it hard to tell from other numbers.",
        fix: "Write the number in full with its area code near your other contact details, such as (555) 010-0199, or with a country code if you apply abroad.",
        location: locate(pdf, phone.value),
      },
    ];
  }

  const title = "No phone number found";
  const linked = findLink(pdf, readTel);
  if (linked) {
    return [
      {
        ...finding,
        title,
        evidence: `A link on page ${linked.location.page} calls ${linked.target}, but that number isn’t in the Extracted Text.`,
        likelyCause:
          "The number is stored only in a link behind a word or an icon. Many parsers read the text on the page and skip where links go.",
        fix: "Write the number out in full where the link is. It can still be a link.",
        location: linked.location,
      },
    ];
  }
  return [
    {
      ...finding,
      title,
      evidence:
        "Nothing in the Extracted Text has the form of a phone number, such as (555) 010-0199.",
      likelyCause:
        "The number is missing, is part of a picture, or is written in a way that parsers don’t recognise.",
      fix: "If you want employers to be able to call you, type your number with its area code as ordinary text near the top of the first page.",
    },
  ];
}

/**
 * Reports it only when none of the three is there. Someone can have no jobs, or
 * leave out their skills, so one that is missing isn't a problem in itself.
 */
function noSectionHeading(pdf: ParsedPdf): Finding[] {
  const isRecognised = readSections(pdf).some(({ kind }) =>
    ["work", "education", "skills"].includes(kind),
  );
  if (isRecognised) return [];
  return [
    {
      type: "no-section-heading",
      severity: "warning",
      title: "No work, education or skills heading recognised",
      evidence:
        "No line in the Extracted Text is a heading that we recognise for work, education or skills, so the Parsed Profile has none of them.",
      likelyCause:
        "The headings are missing, are part of a picture, use unusual words, or share a line with other text. Parsers use common headings to tell the parts of a resume apart.",
      fix: "Put a common heading on a line of its own above each part, such as Experience, Education and Skills.",
    },
  ];
}

const MAX_JOBS_LISTED = 5;

/** Reports all the jobs together, because they usually share a cause and a fix. */
function jobDates(pdf: ParsedPdf): Finding[] {
  const affected = readWork(readSections(pdf)).filter(
    ({ job, isSince }) =>
      job.startDate.status !== "found" || (job.endDate.status !== "found" && !isSince),
  );
  const [first] = affected;
  if (!first) return [];

  const listed = affected
    .slice(0, MAX_JOBS_LISTED)
    .map(({ job }) => `${nameOf(job)}: ${describeDates(job)}`);
  const more = affected.length - listed.length;
  if (more > 0) listed.push(`And ${more} more.`);
  const start = first.header[0]!.start;
  const last = first.header.at(-1)!;
  const runs = pdf.runs.filter(
    (run) => run.end > start && run.start < last.start + last.text.length,
  );
  return [
    {
      type: "job-dates",
      severity: "warning",
      title: "Job dates are missing or unreadable",
      evidence: listed.join(" "),
      likelyCause:
        "The dates are left out, incomplete, or written in a way that can be read differently. Parsers use them to work out how long you were in each job.",
      fix: "Give each job a start and an end on the same line, each with a month and a four-digit year, such as March 2019 – June 2023. For a current job, end with Present.",
      ...(runs.length > 0 && { location: toLocation(runs) }),
    },
  ];
}

function nameOf({ title, employer }: Job): string {
  const names = [title, employer].flatMap((field) =>
    field.status === "missing" ? [] : [`“${shorten(field.value)}”`],
  );
  return names.join(", ") || "A job without a title or an employer";
}

function describeDates({ startDate, endDate }: Job): string {
  if (startDate.status === "missing" && endDate.status === "missing") {
    return "no dates that we can read.";
  }
  const problems = [startDate, endDate].flatMap((field) =>
    field.status === "uncertain" ? [`“${field.value}”. ${field.reason}`] : [],
  );
  if (endDate.status === "missing" && startDate.status === "found") {
    problems.push(`“${startDate.value}”, but no end date.`);
  }
  return problems.join(" ");
}

/**
 * Reports each address once. The Findings for a missing email address or phone
 * number cover links to those.
 */
function linkNotWrittenOut(
  { text, pages }: ParsedPdf,
  { contact }: ParsedProfile,
): Finding[] {
  const written = writtenContacts(text);
  const phones = new Set(written.phones.map(comparablePhone));
  const isLinkWritten = linkFinder(written.withoutEmails);
  const isWritten = (url: string) => {
    const email = readMailto(url);
    if (email) {
      return (
        contact.email.status !== "found" ||
        written.emails.includes(email.toLowerCase())
      );
    }
    const phone = readTel(url);
    if (phone) {
      return (
        contact.phone.status !== "found" ||
        phones.has(comparablePhone(phoneDigits(phone)))
      );
    }
    return !/^https?:/i.test(url) || isLinkWritten(url);
  };

  const findings = new Map<string, Finding>();
  for (const [index, { links }] of pages.entries()) {
    for (const { url, region } of links) {
      const key = simplifyLink(url);
      if (findings.has(key) || isWritten(url)) continue;
      findings.set(key, {
        type: "link-not-written-out",
        severity: "note",
        title: "Link address is not written out",
        evidence: `A link on page ${index + 1} goes to ${readMailto(url) ?? readTel(url) ?? url}, but that isn’t in the Extracted Text.`,
        likelyCause:
          "The link is behind a word, an icon or a shorter version of its address. Many parsers keep only the text you can see.",
        fix: "If employers need this link, write its address out, such as example.com/portfolio. It can still be a link.",
        location: { page: index + 1, region },
      });
    }
  }
  return [...findings.values()];
}

/** Leaves only what makes one web address differ from another. */
const simplifyLink = (text: string) =>
  decode(text)
    .toLowerCase()
    .replace(/https?:\/\/|www\.|(?<![a-z\d])[a-z]{2}\.(?=linkedin\.com)/g, "")
    .replace(/[?&](?:utm_[a-z]+|trk)=[^&#\s]*/g, "")
    .replace(/\/$/, "");

/** Tells whether a link's address is in some text. */
function linkFinder(text: string): (url: string) => boolean {
  const simple = simplifyLink(text);
  const joined = simple.replace(/\s+/g, "");
  return (url) => {
    const address = simplifyLink(url);
    let at = simple.indexOf(address);
    // A long address can continue on the next line.
    if (at < 0) return joined.includes(address);
    for (; at >= 0; at = simple.indexOf(address, at + address.length)) {
      // It could be the start of another, such as example.com/jo-sample.
      const next = simple.slice(at + address.length, at + address.length + 2);
      if (!/^[\p{L}\p{N}_-]/u.test(next)) return true;
    }
    return false;
  };
}

/** Leaves out a country code, or the 0 that it replaces, which are optional. */
const comparablePhone = (digits: string) => digits.slice(-9);

// Half an inch. Ordinary resumes with narrow margins start their text here, and
// text above it is where word processors put page headers.
const MARGIN_POINTS = 36;

/** How much of the page, from the top or bottom, a header or footer can take. */
const HEADER_SHARE = 0.2;

/** Reports each margin once, for the details that are nowhere else. */
function contactInMargin(
  pdf: ParsedPdf,
  { contact }: ParsedProfile,
): Finding[] {
  const { name, email, phone, location, links } = contact;
  const details = [name, email, phone, location, ...links].filter(
    (field) => field.status !== "missing",
  );
  // Some programs mark a whole page like this, which then says nothing.
  const hasContent = pdf.runs.some((run) => !run.isArtifact);

  const margins = new Map<string, { place: string; values: string[]; location: Location }>();
  for (const { value } of details) {
    const drawn = occurrences(pdf, value);
    const [first] = drawn;
    if (!first) continue;
    if (!drawn.every((runs) => runs.every((run) => isInMargin(pdf, run, hasContent)))) {
      continue;
    }
    const { page, region } = toLocation(first);
    const edge = region.y < 0.5 ? "top" : "bottom";
    const place = `${edge} margin of page ${page}`;
    const margin = margins.get(place);
    margins.set(place, {
      place,
      values: [...(margin?.values ?? []), value],
      location: {
        page,
        region: margin?.location.region
          ? union([margin.location.region, region])
          : region,
      },
    });
  }

  return [...margins.values()].map(({ place, values, location }) => ({
    type: "contact-in-margin",
    severity: "note",
    title: "Contact details are in the page margin",
    evidence: `${values.map((value) => `“${value}”`).join(", ")}: only in the ${place}.`,
    likelyCause:
      "They are in a page header or footer, or very close to the edge of the page. Some parsers skip those areas.",
    fix: "Move your contact details into the main part of the first page, below the header. They can stay in the header too.",
    location,
  }));
}

function isInMargin(
  { pages }: ParsedPdf,
  { page, region, isArtifact }: TextRun,
  hasContent: boolean,
): boolean {
  const height = pages[page - 1]?.height ?? 0;
  const share =
    isArtifact && hasContent ? HEADER_SHARE : MARGIN_POINTS / height;
  return region.y + region.height <= share || region.y >= 1 - share;
}

/** The first link that `read` gets something from. */
function findLink(
  { pages }: ParsedPdf,
  read: (url: string) => string | undefined,
): { target: string; location: Location } | undefined {
  for (const [index, { links }] of pages.entries()) {
    for (const { url, region } of links) {
      const target = read(url);
      if (target) return { target, location: { page: index + 1, region } };
    }
  }
}

/** The address that a link opens an email to. */
const readMailto = (url: string) =>
  /^mailto:/i.test(url) ? EMAIL.exec(decode(url.slice(7)))?.[0] : undefined;

/** The number that a link calls. */
const readTel = (url: string) =>
  /^tel:/i.test(url)
    ? /^[+\d][\d\s().-]{4,30}/.exec(decode(url.slice(4)))?.[0]
    : undefined;

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

const shorten = (text: string) =>
  text.length > 80 ? `${text.slice(0, 80)}…` : text;
