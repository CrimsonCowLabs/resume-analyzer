import type { ParsedPdf } from "./read-pdf.ts";
import type { Finding, Location, Severity } from "./types.ts";

type Rule = (pdf: ParsedPdf) => Finding[];

const rules: Rule[] = [noEmail];

const rank: Record<Severity, number> = { critical: 0, warning: 1, note: 2 };

/** Runs every rule and returns what they found, most severe first. */
export function findProblems(pdf: ParsedPdf): Finding[] {
  return rules
    .flatMap((rule) => rule(pdf))
    .sort((a, b) => rank[a.severity] - rank[b.severity]);
}

// The lengths are limited so that a hostile PDF can't make matching slow.
const EMAIL =
  /[\p{L}\p{N}._%+'-]{1,64}@(?:[\p{L}\p{N}-]{1,63}\.){1,8}\p{L}{2,63}/u;

function noEmail({ text, pages }: ParsedPdf): Finding[] {
  if (EMAIL.test(text)) return [];

  const finding = {
    type: "no-email",
    severity: "critical",
    title: "No email address found",
  } as const;

  const linked = findEmailLink(pages);
  if (linked) {
    return [
      {
        ...finding,
        evidence: `A link on page ${linked.location.page} opens an email to ${linked.email}, but that address isn’t in the Extracted Text.`,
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
      evidence:
        "Nothing in the Extracted Text has the form of an email address, such as name@example.com.",
      likelyCause:
        "The address is missing, is part of a picture, or is written in a way that parsers don’t recognise, such as with spaces in it.",
      fix: "Type your full email address as ordinary text near the top of the first page, then export the PDF again.",
    },
  ];
}

function findEmailLink(pages: ParsedPdf["pages"]) {
  for (const [index, { links }] of pages.entries()) {
    for (const { url, region } of links) {
      const email = /^mailto:/i.test(url) && EMAIL.exec(decode(url.slice(7)));
      if (email) {
        const location: Location = { page: index + 1, region };
        return { email: email[0], location };
      }
    }
  }
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
