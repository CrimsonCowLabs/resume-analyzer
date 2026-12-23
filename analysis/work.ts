import type { DateSpan } from "./dates.ts";
import {
  couldBeName,
  isBullet,
  isPlace,
  isProse,
  readEntryLines,
  splitAtCommas,
  splitLine,
  withoutPlace,
  wordFinder,
  type EntryDate,
  type EntryLines,
  type Part,
} from "./entries.ts";
import { found, known, missing, uncertain } from "./fields.ts";
import type { Section, SectionLine } from "./sections.ts";
import type { Field, Job } from "./types.ts";

export type WorkEntry = {
  job: Job;
  /** The lines that name it, or else its first line. */
  header: SectionLine[];
  /** Whether its date says "since", so that it needs no end. */
  isSince: boolean;
};

/** Far more than anyone has. It limits what a hostile PDF can fill. */
const MAX_JOBS = 100;

/** Reads each job in the sections about work, in order. */
export function readWork(sections: Section[]): WorkEntry[] {
  return sections
    .filter(({ kind, lines }) => kind === "work" && lines.length > 0)
    .flatMap(({ lines }) => readSection(readEntryLines(lines)))
    .slice(0, MAX_JOBS);
}

const hasTitleWord = wordFinder(`
  manager engineer developer assistant associate lead leader director analyst
  consultant coordinator co-ordinator supervisor intern trainee apprentice clerk
  cashier driver nurse teacher tutor lecturer professor researcher scientist chef
  cook waiter waitress server barista bartender host hostess receptionist secretary
  technician mechanic electrician plumber carpenter operator worker labourer laborer
  picker packer administrator officer representative rep agent advisor adviser
  specialist strategist planner buyer designer architect editor writer journalist
  photographer producer programmer tester accountant bookkeeper auditor lawyer
  attorney paralegal solicitor counsel physician doctor surgeon pharmacist therapist
  dentist veterinarian paramedic caregiver carer counselor counsellor instructor
  trainer coach librarian curator translator interpreter recruiter merchandiser
  salesperson owner founder co-founder president principal chief executive foreman
  inspector guard cleaner janitor housekeeper gardener farmer pilot captain sergeant
  volunteer fellow contractor freelancer freelance ambassador controller economist
  statistician biologist chemist physicist geologist handler loader stocker
  superintendent steward attendant dispatcher expert assembler machinist welder
  painter builder surveyor marketer copywriter illustrator animator artist musician
  head vp ceo cto cfo coo internship apprenticeship temp crew porter courier
  practitioner scholar postdoc partner
`);

const hasEmployerWord = wordFinder(`
  inc ltd llc llp plc gmbh corp corporation company co limited group holdings
  university college school hospital clinic bank store stores partners solutions
  technologies systems services industries enterprises associates foundation
  institute council ministry department agency authority trust labs laboratories
  studio studios restaurant café cafe hotel airlines logistics consulting media
  ventures international bakery pharmacy church museum library society association
`);
const isCompany = wordFinder("inc ltd llc llp plc gmbh corp corporation limited");

const isTitle = ({ text }: Part) => hasTitleWord(text) && !isCompany(text);
const isEmployer = (part: Part) => hasEmployerWord(part.text) && !isTitle(part);

type Entry = {
  header: number[];
  date?: DateSpan;
  description: number[];
};

function readSection(section: EntryLines): WorkEntry[] {
  return toJobs(section, findEntries(section));
}

// ---- Which lines belong to which job ----

function findEntries(section: EntryLines): Entry[] {
  const { lines, undated } = section;
  const periods = firstOnEachLine(section.dates.filter(({ isRange }) => isRange));
  const isNameLike = (line: number) =>
    undated[line]!.trim() !== "" && !isProse(undated[line]!);

  // The first job shows how many lines come before the dates.
  let above = 0;
  const headers: { date: EntryDate; from: number }[] = [];
  for (const [index, date] of periods.entries()) {
    const previous = periods[index - 1];
    const floor = previous ? previous.lastLine + 1 : 0;
    const limit = previous ? above : 3;
    let from = date.firstLine;
    while (
      from > floor &&
      date.firstLine - from < limit &&
      isNameLike(from - 1) &&
      belongsAbove(section, from - 1, date, headers[0])
    ) {
      from--;
    }
    if (!previous) above = date.firstLine - from;
    headers.push({ date, from });
  }

  const entries: Entry[] = [];
  let at = 0;
  for (const [index, { date, from }] of headers.entries()) {
    readUndated(section, at, from, entries);
    const end = headers[index + 1]?.from ?? lines.length;
    const header = lineNumbers(from, date.lastLine + 1);
    at = extendHeader(section, header, end);
    entries.push({ header, date, description: [] });
  }
  readUndated(section, at, lines.length, entries);
  return entries;
}

const lineNumbers = (from: number, to: number) =>
  Array.from({ length: Math.max(to - from, 0) }, (_, index) => from + index);

function firstOnEachLine(dates: EntryDate[]): EntryDate[] {
  return dates.filter(
    ({ firstLine }, index) => index === 0 || dates[index - 1]!.lastLine < firstLine,
  );
}

/** Whether a line above some dates names their job, and not the one before. */
function belongsAbove(
  section: EntryLines,
  line: number,
  date: EntryDate,
  first?: { date: EntryDate; from: number },
): boolean {
  const parts = partsOf(section, [line]);
  const below = partsOf(section, lineNumbers(line + 1, date.lastLine + 1));
  if (below.length > 1 && below.some(isTitle) && parts.some(isTitle)) return false;
  if (!first) return true;
  if (parts.some((part) => isTitle(part) || isEmployer(part))) return true;
  // Otherwise it must look like the same line of the first job.
  const same = section.lines[first.date.firstLine - (date.firstLine - line)];
  return same?.style === section.lines[line]!.style;
}

/** Adds the lines after the dates that still name the job. Returns the next. */
function extendHeader(section: EntryLines, header: number[], end: number): number {
  let next = header.at(-1)! + 1;
  while (next < end && header.length < 6) {
    const text = section.undated[next]!;
    if (text.trim() !== "" && isProse(text)) break;
    const parts = partsOf(section, header);
    const more = partsOf(section, [next]);
    // "Logos for small shops" is no employer, unlike "Example Goods".
    const isPhrase = /^\p{Lu}[\p{L}'’-]*(?:\s\p{Ll}[\p{L}'’-]*){2,12}$/u.test(text.trim());
    if (isPhrase && !more.some((part) => isTitle(part) || isEmployer(part))) break;
    const isMissing = [isTitle, isEmployer].some(
      (isKind) => more.some(isKind) && !parts.some(isKind),
    );
    if (more.length > 0 && parts.length > 1 && !isMissing) {
      const isEmployer = couldBeEmployer(section, header, next);
      if (!isEmployer || !looksLikeHeader(section, next, end)) break;
    }
    header.push(next++);
  }
  return next;
}

/**
 * Whether a line can be the employer although the title seems to have one, as
 * under "Software Engineer, Payments".
 */
function couldBeEmployer(section: EntryLines, header: number[], line: number): boolean {
  const named = namesOn(section, header);
  const parts = partsOf(section, header);
  const [name, ...others] = partsOf(section, [line]);
  return (
    named.length === 1 &&
    parts.length === 2 &&
    parts.some(isTitle) &&
    !parts.some(isEmployer) &&
    name !== undefined &&
    others.length === 0 &&
    !isTitle(name) &&
    name.text.split(/\s+/).length <= 5 &&
    !isProse(section.undated[line]!)
  );
}

/** Whether a line stands out from the description after it. */
function looksLikeHeader(section: EntryLines, line: number, end: number): boolean {
  const { lines, undated } = section;
  const hasPlace = namesOn(section, [line])[0]?.text !== undated[line]!.trim();
  if (hasPlace) return true;
  const next = line + 1 < end ? lines[line + 1] : undefined;
  return next !== undefined && (isBullet(next.text) || next.style !== lines[line]!.style);
}

/** Shares out lines without a period between the job before and undated jobs. */
function readUndated(
  section: EntryLines,
  from: number,
  end: number,
  entries: Entry[],
) {
  let line = from;
  while (line < end) {
    const isFirst = entries.length === 0;
    if (isFirst || startsUndated(section, line, entries)) {
      const isNamed = !isProse(section.undated[line]!);
      const header = isNamed ? [line] : [];
      const next = isNamed ? extendHeader(section, header, end) : line;
      entries.push({ header, date: singleDate(section, header), description: [] });
      if (next > line) {
        line = next;
        continue;
      }
    }
    entries.at(-1)!.description.push(line++);
  }
}

const singleDate = ({ dates }: EntryLines, header: number[]) =>
  dates.find(({ firstLine }) => header.includes(firstLine));

/** Whether a line names a job that has no period. */
function startsUndated(section: EntryLines, line: number, entries: Entry[]): boolean {
  const { lines, undated } = section;
  const text = undated[line]!;
  if (text.trim() === "" || isProse(text)) return false;
  const parts = partsOf(section, [line]);
  const names = parts.some((part) => isTitle(part) || isEmployer(part));
  if (parts.length > 1 && parts.filter(isTitle).length === 1) return true;
  // A title on its own, after a sentence that has ended.
  const isTitleOnly = parts.length === 1 && isTitle(parts[0]!);
  if (isTitleOnly && text.trim().split(/\s+/).length <= 5 && /\.\s*$/.test(lines[line - 1]?.text ?? "")) {
    return true;
  }

  const style = lines[entries[0]?.header[0] ?? line]!.style;
  const isDescribed = entries.some(({ description }) =>
    description.some((other) => lines[other]!.style === style),
  );
  const last = entries.at(-1)!.description;
  return names && last.length > 0 && !isDescribed && lines[line]!.style === style;
}

// ---- What the lines say ----

const namesOn = (section: EntryLines, header: number[]): Part[] =>
  header
    .flatMap((line) => splitLine(section, line, hasTitleWord))
    .filter(
      (part) =>
        !isPlace(part) || (couldBeName(part) && (isTitle(part) || isEmployer(part))),
    )
    .map(withoutPlace);

/** The parts that can be an employer or a title. */
function partsOf(section: EntryLines, header: number[]): Part[] {
  const parts = namesOn(section, header);
  if (parts.length !== 1) return parts;
  return splitAtCommas(parts[0]!).filter(
    (piece, index) => index === 0 || !isPlace(piece),
  );
}

type Names = { title: Field; employer: Field };

function toJobs(section: EntryLines, entries: Entry[]): WorkEntry[] {
  const jobs: WorkEntry[] = [];
  // An employer above several jobs, and whether it is only for the next one.
  let shared: { value: string; isNext: boolean } | undefined;
  for (const [index, entry] of entries.entries()) {
    const parts = partsOf(section, entry.header);
    const next = entries[index + 1];
    const [only] = parts;
    if (only && parts.length === 1 && !isTitle(only) && next && entry.description.length === 0) {
      const nextParts = partsOf(section, next.header);
      if (nextParts.length === 1 && isTitle(nextParts[0]!)) {
        shared = { value: only.text, isNext: true };
        continue;
      }
    }

    const names = readNames(parts);
    if (names.employer.status === "missing" && only && isTitle(only)) {
      if (shared) {
        names.employer = shared.isNext
          ? found(shared.value)
          : uncertain(
              shared.value,
              "It is written only above an earlier job, so this one may be recorded without it.",
            );
      }
    } else {
      const employer = parts.find(({ text }) =>
        names.employer.status === "found" && text === names.employer.value,
      );
      const title = parts.find((part) => part !== employer && isTitle(part));
      shared =
        employer && title && employer.line < title.line
          ? { value: employer.text, isNext: false }
          : undefined;
    }
    if (shared) shared.isNext = false;

    const town = namesOn(section, entry.header).find((part) => part.town)?.town;
    const [firstLine] = entry.description;
    if (names.employer.status === "missing" && town) {
      names.employer = uncertain(town, "It could be a place and not the employer.");
    } else if (
      names.employer.status === "found" &&
      firstLine !== undefined &&
      couldBeEmployer(section, entry.header, firstLine)
    ) {
      names.employer = uncertain(
        names.employer.value,
        "It could be part of the job title, with the employer on the next line.",
      );
    }

    const description = entry.description
      .map((line) => section.lines[line]!.text.trim())
      .join("\n");
    jobs.push({
      job: {
        ...names,
        ...readPeriod(entry.date),
        description: description ? found(description) : missing,
      },
      header: (entry.header.length > 0 ? entry.header : entry.description.slice(0, 1)).map(
        (line) => section.lines[line]!,
      ),
      isSince: entry.date?.isSince ?? false,
    });
  }
  return jobs;
}

function readNames(parts: Part[]): Names {
  const [first, second] = parts;
  if (!first) return { title: missing, employer: missing };
  const titles = parts.filter(isTitle);
  const employers = parts.filter(isEmployer);
  if (!second) {
    if (titles.length > 0) return { title: found(first.text), employer: missing };
    if (employers.length > 0) return { title: missing, employer: found(first.text) };
    return {
      title: uncertain(first.text, "Nothing shows whether it is the job title or the employer."),
      employer: missing,
    };
  }

  const title =
    titles.length === 1
      ? titles[0]
      : titles.length === 0 && employers.length === 1 && parts.length === 2
        ? parts.find((part) => part !== employers[0])
        : undefined;
  if (!title) {
    const problem = "The text doesn’t show which is the job title and which is the employer.";
    return { title: uncertain(first.text, problem), employer: uncertain(second.text, problem) };
  }
  const others = parts.filter((part) => part !== title);
  const employer = employers.length === 1 ? employers[0]! : others[0]!;
  const isOnlyChoice = others.length === 1 || employers.length === 1;
  return {
    title: found(title.text),
    employer: known(
      employer.text,
      isOnlyChoice ? undefined : "Other text next to it could be the employer too.",
    ),
  };
}

function readPeriod(date?: DateSpan): { startDate: Field; endDate: Field } {
  if (!date) return { startDate: missing, endDate: missing };
  const { from, to, isRange } = date;
  if (!isRange) {
    return {
      startDate: uncertain(
        from.value,
        from.problem ?? "There is only one date, so it could be the start or the end.",
      ),
      endDate: missing,
    };
  }
  return {
    startDate: known(from.value, from.problem),
    endDate: to ? known(to.value, to.problem) : missing,
  };
}
