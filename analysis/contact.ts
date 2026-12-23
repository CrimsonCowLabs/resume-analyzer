import { isRegion } from "./places.ts";
import type { ParsedPdf } from "./read-pdf.ts";
import {
  isHeading,
  lineFinder,
  segments,
  toLines,
  topLines,
  type Line,
} from "./text.ts";
import type { ContactDetails, Field, KnownField } from "./types.ts";

// A PDF is untrusted, so every pattern here has a limit on what it repeats, and
// never offers two ways to match the same characters. That keeps matching fast
// whatever the text is.

/** A field, and where its value starts in the text. */
type Match = { start: number; field: KnownField };

/**
 * Reads the contact details that a Generic ATS would. Every value is a part of
 * the text as it stands: something split or scrambled is uncertain or missing.
 */
export function readContactDetails(pdf: ParsedPdf): ContactDetails {
  const { text } = pdf;
  const emails = findEmails(text);
  const area = contactArea(text, emails);

  // Each kind is blanked out once found, so that no part of it is taken for
  // something else, such as an email address's domain for a link.
  let rest = blank(text, emails);
  const links = findLinks(rest, area);
  rest = blank(rest, links);
  const phones = findPhones(rest, area);
  rest = blank(rest, phones);
  const name = findName(pdf, rest);
  if (name) rest = blank(rest, [name]);

  return {
    name: name?.field ?? { status: "missing" },
    email: best(emails),
    phone: best(phones),
    location: best(findLocations(rest, area)),
    links: uniqueLinks(links),
  };
}

/** The first that was found, or else the first that is uncertain. */
function best(matches: Match[]): Field {
  const match =
    matches.find(({ field }) => field.status === "found") ?? matches[0];
  return match?.field ?? { status: "missing" };
}

const found = (value: string): KnownField => ({ status: "found", value });

const uncertain = (value: string, reason: string): KnownField => ({
  status: "uncertain",
  value,
  reason,
});

/** Replaces matches with spaces, so that everything else stays in its place. */
function blank(text: string, matches: Match[]): string {
  let result = "";
  let from = 0;
  for (const { start, field } of matches) {
    const end = start + field.value.length;
    if (start < from) continue;
    result += text.slice(from, start) + " ".repeat(end - start);
    from = end;
  }
  return result + text.slice(from);
}

const byPosition = (a: Match, b: Match) => a.start - b.start;

// ---- Where contact details are ----

/**
 * The starts of the lines where a word on its own can be taken for a contact
 * detail: those at the top, and those next to an email address in its section.
 */
function contactArea(text: string, emails: Match[]): Set<number> {
  const area = new Set(topLines(text).map(({ start }) => start));
  const isReference = referenceFinder(text);
  const email = emails.find(({ start }) => !isReference(start));
  if (email) {
    const lines = toLines(text);
    const at = lines.findLastIndex(({ start }) => start <= email.start);
    for (const step of [-1, 1]) {
      for (let distance = 0; distance <= 2; distance++) {
        const line = lines[at + step * distance];
        if (!line || isHeading(line.text)) break;
        area.add(line.start);
      }
    }
  }
  return area;
}

/** Tells whether a place in the text is in a list of references. */
function referenceFinder(text: string): (at: number) => boolean {
  const lines = toLines(text);
  const first = lines.findIndex(({ text }) =>
    /^(?:professional )?references\s?:?$/i.test(text.trim()),
  );
  if (first < 0) return () => false;
  const { start } = lines[first]!;
  const next = lines.slice(first + 1).find((line) => isHeading(line.text));
  const end = next?.start ?? text.length;
  return (at) => at >= start && at < end;
}

/** Makes what is in a list of references uncertain. */
function doubtReferences(text: string, matches: Match[]): Match[] {
  const isReference = referenceFinder(text);
  return matches.map((match) =>
    match.field.status === "found" && isReference(match.start)
      ? {
          ...match,
          field: uncertain(
            match.field.value,
            "It is in a list of references, so it could be someone else’s.",
          ),
        }
      : match,
  );
}

/** Whether a line is too long to be a line of contact details. */
const isProse = ({ text }: Line) =>
  text.length > 300 || text.trim().split(/\s+/).length > 15;

// ---- Email ----

const LOCAL = String.raw`[\p{L}\p{N}_][\p{L}\p{N}._%+'-]{0,63}`;
const DOMAIN_PART = String.raw`[\p{L}\p{N}-]{1,63}`;
const DOMAIN = String.raw`(?:${DOMAIN_PART}\.){1,8}\p{L}{2,63}`;

export const EMAIL = new RegExp(`${LOCAL}@${DOMAIN}`, "u");
const ALL_EMAILS = new RegExp(EMAIL, "gu");

const SPLIT_EMAILS = new RegExp(
  [
    String.raw`${LOCAL}\s?@\s?${DOMAIN}`,
    String.raw`${LOCAL}@${DOMAIN_PART}\s${DOMAIN}`,
    String.raw`${LOCAL}@${DOMAIN_PART}(?:\s\.\s?|\.\s)\p{L}{2,63}`,
    String.raw`${LOCAL}\s?[\[(]\s?at\s?[\])]\s?${DOMAIN_PART}\s?(?:\.|[\[(]\s?dot\s?[\])])\s?\p{L}{2,63}`,
  ].join("|"),
  "giu",
);

function findEmails(text: string): Match[] {
  const whole = [...text.matchAll(ALL_EMAILS)].map((match): Match => {
    const [value] = match;
    // Enough on each side to show whether the address goes on there.
    const end = match.index + value.length;
    const before = text.slice(Math.max(match.index - 80, 0), match.index);
    const after = text.slice(end, end + 5);
    const runsOn =
      before.endsWith(".") ||
      /^[\p{N}@_/]/u.test(after) ||
      /\p{Ll}\p{Lu}/u.test(value.slice(value.lastIndexOf("."))) ||
      /^[\d.-]{0,8}\d{3}[.-]?\d{4}\p{L}/u.test(value);
    const isSplit =
      // "j o@example.com"
      (value[1] === "@" && /(?:^|\s)\p{L}\s$/u.test(before)) ||
      // "jo." and "sample@example.com" on two lines
      /(?:^|\n)\S+[._-]\n$/.test(before) ||
      // "jo@example.co" and "m" on two lines
      /^\n\p{Ll}{1,3}(?:\n|$)/u.test(after);
    return {
      start: match.index,
      field: runsOn
        ? uncertain(value, "It runs into the text next to it.")
        : isSplit
          ? uncertain(value, "A space or a new line seems to cut it off.")
          : found(value),
    };
  });
  const split = [...blank(text, whole).matchAll(SPLIT_EMAILS)].map(
    ({ index, 0: value }): Match => ({
      start: index,
      field: uncertain(
        value,
        /[[(]/.test(value)
          ? "It uses words in place of the symbols in an address."
          : "It has a space in it, so it isn’t a complete address.",
      ),
    }),
  );
  return doubtReferences(text, [...whole, ...split].sort(byPosition));
}

// ---- Links ----

const WEB_ADDRESSES = /(?<![\p{L}\p{N}])https?:\/\/[^\s<>"|•]{1,2000}/giu;
const DOMAINS =
  /(?<![\p{L}\p{N}_@./-])(?:[a-z\d-]{1,63}\.){1,5}[a-z]{2,24}(?![\p{L}\p{N}@-])(?:\/[^\s<>"|•]{0,2000})?/giu;

// Without "http" or "www", only these endings make a link. Those that are also
// kinds of file or parts of a product's name are left out, such as ".js".
const ENDINGS = new Set(
  "com org net edu gov io dev app me co uk us ca au nz ie in de fr es it nl be ch at se no dk fi pt br mx jp sg za eu info biz xyz tech site online page blog design website space cloud ai gg tv link bio pro name works studio codes engineer software".split(
    " ",
  ),
);
const PRODUCTS = new Set(["asp.net", "ado.net", "vb.net", "ml.net", "socket.io"]);

function findLinks(text: string, area: Set<number>): Match[] {
  const full = [...text.matchAll(WEB_ADDRESSES)].flatMap(({ index, 0: value }) =>
    /^https?:\/\/[^/]+\.[^/]/i.test(value) ? [toLink(text, index, value)] : [],
  );
  const rest = blank(text, full);
  const lineAt = lineFinder(text);
  const short = [...rest.matchAll(DOMAINS)].flatMap(({ index, 0: value }) => {
    const host = value.split("/", 1)[0]!.toLowerCase();
    const isKnown =
      host.startsWith("www.") ||
      (ENDINGS.has(host.slice(host.lastIndexOf(".") + 1)) &&
        !PRODUCTS.has(host));
    if (!isKnown) return [];
    if (host === value.toLowerCase() && !host.startsWith("www.")) {
      const line = lineAt(index);
      if (!area.has(line.start) || isProse(line)) return [];
    }
    return [toLink(text, index, value)];
  });
  return [...full, ...short].sort(byPosition);
}

function toLink(text: string, start: number, matched: string): Match {
  let value = matched;
  // Punctuation after a link isn't part of it, nor is a bracket around it.
  while (/[.,;:!?'’”\]}>]$/.test(value) || (value.endsWith(")") && !value.includes("("))) {
    value = value.slice(0, -1);
  }
  const end = start + value.length;
  const isCutOff =
    /[-_=&]$/.test(value) && (end === text.length || text[end] === "\n");
  return {
    start,
    field: isCutOff
      ? uncertain(value, "It seems to be cut off by the end of the line.")
      : found(value),
  };
}

function uniqueLinks(links: Match[]): KnownField[] {
  const unique = new Map(links.map(({ field }) => [field.value, field]));
  return [...unique.values()];
}

// ---- Phone ----

/** What can stand between two digits. It never includes the end of a line. */
const GAP = String.raw`(?:(?!\n)[\s.()\u2010-\u2015\u2212-]){0,3}`;
const SPACE = String.raw`(?:(?!\n)\s)`;
const NUMBER_END = String.raw`(?!\p{N}|[-./]\p{N})`;
const EXTENSION = String.raw`(?:${SPACE}{0,2},?${SPACE}?(?:extension|ext|x)\.?${SPACE}?\d{1,6}(?!\d))?`;

const PHONES = new RegExp(
  String.raw`(?<![\p{L}\p{N}/@#_]|\p{N}[-.])(?:` +
    [
      // North America: (555) 010-0199, with or without a 1 or +1.
      String.raw`(?:\+?1${GAP})?(?:\(\d{3}\)|\d{3}(?!\d))${GAP}\d{3}(?!\d)${GAP}\d{4}`,
      // Anywhere, with a country code.
      String.raw`\+\d(?:${GAP}\d){8,14}`,
      // Many countries, with a 0 before the area code.
      String.raw`\(?0\d(?:${GAP}\d){7,12}`,
      String.raw`\d{10,11}`,
    ].join("|") +
    `)${NUMBER_END}${EXTENSION}`,
  "giu",
);

/** Shapes that are too common elsewhere to count outside the contact details. */
const LOCAL_PHONES = new RegExp(
  String.raw`(?<![\p{L}\p{N}/@#_+.-])(?:\d{3}${SPACE}\d{3}${SPACE}\d{3}|\d{5}${SPACE}\d{5}|0\d{2,4}/${SPACE}?\d{5,9})(?!${SPACE}?\p{N}|[-./]\p{N})`,
  "gu",
);

const LABELLED_PHONES = new RegExp(
  String.raw`(?<!\p{L})(?:(?:telephone|phone|tel|mobile|mob|cell|cellphone|ph|whatsapp)(?:${SPACE}?(?:number|no))?\.?${SPACE}?:?|[tpmc]:)${SPACE}{0,2}([+(]?\d(?:${GAP}\d){6,14}${NUMBER_END}${EXTENSION})`,
  "giu",
);

const OTHER_NUMBER =
  /(?:\b(?:fax|id|no|nr|number|licen[cs]e|certificate|registration|account|ref|reference|isbn|issn|member|membership|patent|order|case|ticket|invoice|serial|grant|budget)\b\.?|#)\s?:?\s?$/i;

/** Two dates in digits, such as 05.2016 - 02.2019, or the start of them. */
const DATES =
  /^(?:\d\d\D)?\d\d\D(?:19|20)\d\d\D{1,3}\d\d\D|^(?:\d\d)?(?:19|20)\d\d\D{1,3}(?:\d\d)?(?:19|20)\d\d$/;

function findPhones(text: string, area: Set<number>): Match[] {
  const lineAt = lineFinder(text);
  const labelled = [...text.matchAll(LABELLED_PHONES)].flatMap((match): Match[] => {
    const value = match[1]!;
    if (DATES.test(value)) return [];
    const isShort = phoneDigits(value).length < 8;
    return [
      {
        start: match.index + match[0].length - value.length,
        field: isShort
          ? uncertain(value, "It is too short to include an area code.")
          : found(value),
      },
    ];
  });
  let rest = blank(text, labelled);
  const others = [...rest.matchAll(PHONES)].flatMap(
    ({ index, 0: value }): Match[] => {
      const { start } = lineAt(index);
      const before = text.slice(Math.max(start, index - 30), index);
      if (DATES.test(value) || OTHER_NUMBER.test(before)) return [];
      const groups = value.match(/\d+/g) ?? [];
      // Such as "0 1 2 3 4 5 6 7 8 9".
      if (value.startsWith("0") && groups.some(({ length }) => length < 2)) {
        return [];
      }
      const isBare = /^\d+$/.test(value);
      return [
        {
          start: index,
          field:
            isBare && !area.has(start)
              ? uncertain(
                  value,
                  "It is a plain row of digits away from the other contact details, so it could be another kind of number.",
                )
              : found(value),
        },
      ];
    },
  );
  rest = blank(rest, others);
  const local = [...rest.matchAll(LOCAL_PHONES)].flatMap(
    ({ index, 0: value }): Match[] => {
      const { start } = lineAt(index);
      const isOther = OTHER_NUMBER.test(rest.slice(Math.max(start, index - 30), index));
      return area.has(start) && !isOther
        ? [{ start: index, field: found(value) }]
        : [];
    },
  );
  return doubtReferences(
    text,
    [...labelled, ...others, ...local].sort(byPosition),
  );
}

/** The digits of a phone number, without its extension. */
export const phoneDigits = (phone: string) =>
  phone.replace(/[;,ex].*$/is, "").replace(/\D/g, "");

/**
 * Every phone number and email address in the text, uncertain ones included,
 * because the text shows those too.
 */
export function writtenContacts(text: string) {
  const emails = findEmails(text);
  return {
    emails: emails.map(({ field }) => field.value.toLowerCase()),
    phones: findPhones(text, contactArea(text, emails)).map(({ field }) =>
      phoneDigits(field.value),
    ),
    withoutEmails: blank(text, emails),
  };
}

// ---- Name ----

/** How many lines from the top a name is looked for in. */
const MAX_NAME_LINES = 5;

const TITLE =
  /^(?:resume|résumé|curriculum vitae|cv|name|full name|contact|contact details|contact information|personal details|personal information)$/iu;
const PRONOUNS = /\s?\((?:she|he|they)(?:\/\p{L}{2,6}){1,2}\)$/iu;
const TITLE_AROUND =
  /^(?:resume|résumé|curriculum vitae|cv)(?: of)? | (?:resume|résumé|curriculum vitae|cv)$/giu;

// Words that are common near the top of a resume and rare as names.
const NOT_NAMES = new Set(
  "engineer engineering developer manager management designer lead leader analyst consultant director assistant associate specialist coordinator administrator supervisor representative teacher technician officer executive architect scientist accountant registered certified professional senior software warehouse sales marketing project product data customer service services summary profile experience education skills objective about contact address phone mobile email telephone employment work history career references university college school company limited ltd inc llc resume résumé curriculum vitae cv references practitioner researcher recruiter programmer writer editor clerk cashier electrician mechanic attorney paralegal physician therapist strategist planner buyer president founder chief human resources full stack front back end ux ui digital business financial finance operations systems web network security quality healthcare available remote street avenue road team worker driver operator intern student graduate".split(
    " ",
  ),
);

const CREDENTIALS = new Set(
  "PhD PHD MBA MD MA MS MSc MSC BSc BSC BA BS BEng BENG MEng MENG RN BSN MSN DNP NP CPA CFA PMP CSM PE Esq ESQ JD LLM LLB DDS DVM MPH MPA MEd MED EdD EDD DPhil DO LCSW CISSP PHR SPHR SHRM-CP SHRM-SCP ACCA CIPD".split(
    " ",
  ),
);
const isCredential = (word: string) => CREDENTIALS.has(word.replaceAll(".", ""));

const NAME_WORD = /^[\p{Lu}\p{Lt}\p{Lo}][\p{L}\p{M}'’.-]*$|^["“(]\p{Lu}[\p{L}\p{M}'’-]*["”)]$/u;
const PARTICLE =
  /^(?:de|da|do|dos|das|di|del|della|du|la|le|el|al|van|von|der|den|ter|ten|bin|bint|ibn|af|av|zu|y|e|st\.?)$|^(?:al|el)-\p{Lu}[\p{L}\p{M}'’-]*$|^[dl]['’]\p{Lu}[\p{L}\p{M}'’-]*$/u;

type NameReading = { value: string; problem?: string };

function findName(pdf: ParsedPdf, rest: string): Match | undefined {
  const top = topLines(pdf.text).slice(0, MAX_NAME_LINES);
  const largest = largestText(pdf);
  const prominent = largest && nameWithin(rest, largest);
  const last = top.at(-1);
  if (prominent && last && prominent.start <= last.start + last.text.length) {
    return toNameMatch(prominent.value, prominent.start);
  }

  // Set once there is text that a name would normally come before.
  let isLate = false;
  for (const line of top) {
    const text = rest.slice(line.start, line.start + line.text.length);
    for (const { start, value: part } of segments(text)) {
      // Other contact details have been blanked out by now.
      if (text.slice(0, start) !== line.text.slice(0, start)) isLate = true;
      if (TITLE.test(part)) continue;
      const at = line.start + start;
      const isLargest =
        largest !== undefined && largest.start <= at && at < largest.end;
      const name = readName(part);
      if (name && (!name.problem || !isLate || isLargest)) {
        const problem =
          name.problem ??
          (isLate && !isLargest
            ? "Other text comes before it, and it isn’t larger than the rest."
            : undefined);
        return toNameMatch(name.value, at + part.indexOf(name.value), problem);
      }
      isLate = true;
    }
    if (text !== line.text) isLate = true;
  }

  // A layout can put a prominent name late in the PDF's internal order.
  return (
    prominent &&
    toNameMatch(
      prominent.value,
      prominent.start,
      "It is far from the start of the text, where parsers look for a name.",
    )
  );
}

/** The first clear name in a part of the text. */
function nameWithin(text: string, { start, end }: { start: number; end: number }) {
  for (const segment of segments(text.slice(start, end))) {
    const name = readName(segment.value);
    if (name && !name.problem) {
      const at = start + segment.start + segment.value.indexOf(name.value);
      return { value: name.value, start: at };
    }
  }
}

const toNameMatch = (value: string, start: number, problem?: string): Match => ({
  start,
  field: problem ? uncertain(value, problem) : found(value),
});

/** The text on the first page that is larger than the rest, if it is one line. */
function largestText({ text, runs }: ParsedPdf) {
  const onFirstPage = runs.filter(({ page }) => page === 1);
  const size = onFirstPage.reduce(
    (most, { fontSize }) => Math.max(most, fontSize),
    0,
  );
  const isLarge = ({ fontSize }: { fontSize: number }) => fontSize * 1.05 > size;
  const first = onFirstPage.find(isLarge);
  const last = onFirstPage.findLast(isLarge);
  if (!first || !last) return;
  const { start } = first;
  const { end } = last;
  return text.slice(start, end).includes("\n") ? undefined : { start, end };
}

function readName(part: string): NameReading | undefined {
  const untitled = part
    .replace(PRONOUNS, "")
    .replace(TITLE_AROUND, "")
    .trim();
  const [first = "", ...others] = untitled
    .split(/\s?,\s?/)
    .filter((piece, index) => index === 0 || piece !== "");
  const isAllCredentials = others.every((other) =>
    other.split(" ").every(isCredential),
  );
  let words = first.split(/\s+/);
  while (words.length > 2 && isCredential(words.at(-1)!)) words = words.slice(0, -1);
  // The words of the part as they stand, spaces between them included.
  const value = first.slice(0, first.lastIndexOf(words.at(-1)!) + words.at(-1)!.length);

  if (words.some((word) => NOT_NAMES.has(word.toLowerCase()))) return;
  if (isHeading(value) || words.length > 6) {
    // Letters with a space after each one are read as that many words.
    if (words.length < 4 || !words.every(isLetter)) return;
  }
  if (words.length >= 4 && words.every(isLetter)) {
    return { value, problem: "Its letters are read as separate words." };
  }
  if (!words.every((word) => NAME_WORD.test(word) || PARTICLE.test(word))) {
    const isLowerCase = words.every((word) => /^\p{Ll}[\p{L}'’-]+$/u.test(word));
    return isLowerCase && (words.length === 2 || words.length === 3)
      ? { value, problem: "It has no capital letters, so it may not look like a name." }
      : undefined;
  }
  if (words.length === 1) {
    const second = others[0];
    if (second && !isAllCredentials) {
      const isName =
        others.length === 1 &&
        !isRegion(second) &&
        !NOT_NAMES.has(second.toLowerCase()) &&
        second.split(" ").every((word) => NAME_WORD.test(word));
      return isName
        ? { value: untitled, problem: "It seems to have the family name first." }
        : undefined;
    }
    // "Boston, MA" is a place, not a Master of Arts.
    if (second && isRegion(second)) return;
    return { value, problem: "It is only one word." };
  }
  if (others.length > 0 && !isAllCredentials && others.some(startsWithRegion)) return;
  return NAME_WORD.test(words.at(-1)!) ? { value } : undefined;
}

const isLetter = (word: string) => /^\p{L}$/u.test(word);

// ---- Location ----

const POSTCODE = String.raw`(?:\d{5}(?:-\d{4})?|[A-Z]\d[A-Z] ?\d[A-Z]\d|[A-Z]{1,2}\d[A-Z\d]? \d[A-Z]{2}|\d{4})`;
const ONLY_POSTCODE = new RegExp(`^${POSTCODE}$`);
const ENDS_WITH_POSTCODE = new RegExp(` ${POSTCODE}$`);
const CITY = /^\p{Lu}[\p{L}\p{M}.'’-]{1,40}(?: [\p{L}][\p{L}\p{M}.'’-]{0,40}){0,3}$/u;
const UK_CITY_AND_POSTCODE = /^(.{2,60}) [A-Z]{1,2}\d[A-Z\d]? \d[A-Z]{2}$/;
const US_CITY_AND_STATE = /^(.{2,60}) ([A-Z]{2})(?: \d{5}(?:-\d{4})?)?$/;
const LOCATION_LABEL = /^(?:address|location|based in|lives in|home)$/i;

const startsWithRegion = (part: string) =>
  isRegion(part.replace(ENDS_WITH_POSTCODE, ""));

const isCity = (text: string) =>
  CITY.test(text) &&
  !text.split(" ").some((word) => NOT_NAMES.has(word.toLowerCase()));

function findLocations(text: string, area: Set<number>): Match[] {
  return toLines(text).flatMap((line) => {
    if (!area.has(line.start) || isProse(line)) return [];
    let isLabelled = false;
    return segments(line.text).flatMap(({ start, value: part }): Match[] => {
      const wasLabelled = isLabelled;
      isLabelled = LOCATION_LABEL.test(part);
      if (isLabelled) return [];
      const place = readPlace(part);
      if (place) {
        const at = line.start + start + part.indexOf(place);
        return [{ start: at, field: found(place) }];
      }
      return wasLabelled
        ? [
            {
              start: line.start + start,
              field: uncertain(
                part,
                "It has a label, but no state or country that we recognise.",
              ),
            },
          ]
        : [];
    });
  });
}

/** The town or city in some text, with the region or country after it. */
function readPlace(text: string): string | undefined {
  const uk = UK_CITY_AND_POSTCODE.exec(text);
  if (uk && isCity(uk[1]!)) return text;
  const us = US_CITY_AND_STATE.exec(text);
  if (us && isCity(us[1]!) && isRegion(us[2]!)) return text;

  const parts = [...text.matchAll(/[^,]+/g)].map(({ index, 0: part }) => ({
    start: index + part.length - part.trimStart().length,
    text: part.trim(),
  }));
  for (const [index, city] of parts.entries()) {
    if (!isCity(city.text)) continue;
    let end = 0;
    for (const part of parts.slice(index + 1)) {
      if (!startsWithRegion(part.text) && !ONLY_POSTCODE.test(part.text)) break;
      end = part.start + part.text.length;
    }
    if (end > 0) return text.slice(city.start, end);
  }
}

