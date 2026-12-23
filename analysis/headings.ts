// Which lines are the heading of a section. Shared by everything that fills in
// the Parsed Profile.

export type SectionKind = "work" | "education" | "skills" | "contact" | "other";

const list = (words: string) => words.split(",").map((word) => word.trim());

const NAMES: Record<SectionKind, string[]> = {
  work: list(
    "experience, work, work experience, employment, history, work history, job history, employment experience, professional background, work background, internship, internships, internship experience, employment record, career, military experience, military service, teaching experience, research experience, clinical experience, positions held, industry experience, previous experience, additional experience, other experience, additional work experience, other work experience, relevant work experience, professional work experience, relevant professional experience, relevant employment",
  ),
  education: list(
    "education, academic background, academic history, academics, educational background, education history, educational history, academic qualifications, educational qualifications",
  ),
  skills: list(
    "skills, competencies, core strengths, strengths, expertise, areas of expertise, technologies, tools, abilities, technical proficiencies, computer skills, it skills, soft skills, hard skills, additional skills, other skills, transferable skills, skill set, skillset, skills summary, summary of skills",
  ),
  contact: list(
    "contact, contact details, contact information, contact info, contact me, personal details, personal information, get in touch",
  ),
  other: list(
    "summary, executive summary, profile, personal statement, about, about me, objective, qualifications, summary of qualifications, projects, side projects, selected projects, project experience, certifications, certification, certificates, licenses, licences, publications, selected publications, patents, presentations, conferences, languages, language skills, interests, hobbies, awards, honors, honours, achievements, accomplishments, references, volunteering, volunteer work, volunteer experience, volunteering experience, community service, community involvement, activities, extracurricular activities, leadership, leadership experience, affiliations, memberships, training, courses, professional development, additional information, coursework, highlights, portfolio",
  ),
};

const PREFIX =
  /^(?:selected|other|additional|previous|recent|related|work|professional|employment|relevant|technical|key|core|career|academic|personal) /;

/** The headings of jobs' own parts too, such as "Key achievements". */
const WITHIN_JOBS = new Set(
  list(
    "achievements, accomplishments, highlights, projects, selected projects, technologies, tools, training, leadership, strengths, expertise, activities, awards",
  ),
);

/** Those that often have what they list after them on the same line. */
const BEFORE_LISTS = new Set(
  list(
    "skills, competencies, computer skills, it skills, soft skills, hard skills, additional skills, other skills, languages, certifications, certificates, interests, hobbies",
  ),
);

const kinds = new Map(
  Object.entries(NAMES).flatMap(([kind, names]) =>
    names.map((name) => [name, kind as SectionKind] as const),
  ),
);
// With letters that are read as separate words, the spaces between words go too.
const spaceless = new Map(
  [...kinds.keys()].map((name) => [name.replaceAll(" ", ""), name]),
);

/** Longer lines aren't headings, even with a space after each letter. */
const MAX_LENGTH = 80;

export type Heading = {
  kind: SectionKind;
  /** Whether it says that a section goes on, such as on the next page. */
  isContinued: boolean;
  /** Whether it can also be the heading of a part of a job. */
  isWithinJobs: boolean;
  isAboutProjects: boolean;
  /** Whether it names more than one kind of section, as in "Skills & Interests". */
  isMixed: boolean;
};

/** What a line is the heading of, if it holds nothing else. */
export function readHeading(line: string): Heading | undefined {
  if (line.length > MAX_LENGTH) return;
  const trimmed = line.trim();
  if (/^[•·●◦*-]/.test(trimmed)) return;
  const label = trimmed
    .replace(/^[^\p{L}]{1,6}/u, "")
    .replace(/[\s:|_–—-]{1,6}$/, "");
  const text = label.replace(/\s?[([]?(?:continued|cont\.?|cont['’]d)[)\]]?$/i, "");
  const isContinued = text !== label;

  const names = text
    .toLowerCase()
    .replace(/\s+/g, " ")
    .split(/,? and |,? ?& ?|, | ?\/ ?/)
    .map(knownName);
  const [first] = names;
  if (!first || names.some((name) => !name)) return;
  return {
    kind: kinds.get(first)!,
    isContinued,
    isWithinJobs: names.every((name) => WITHIN_JOBS.has(name!)),
    isAboutProjects: first.endsWith("projects"),
    isMixed: new Set(names.map((name) => kinds.get(name!))).size > 1,
  };
}

function knownName(text: string): string | undefined {
  if (/^\p{L}(?: \p{L}){3,40}$/u.test(text)) {
    const joined = text.replaceAll(" ", "");
    const name = spaceless.get(joined);
    if (name) return name;
    // The prefixes, without their spaces.
    const prefix = PREFIXES.find((word) => joined.startsWith(word));
    return prefix && spaceless.get(joined.slice(prefix.length));
  }
  if (kinds.has(text)) return text;
  const rest = text.replace(PREFIX, "");
  return kinds.has(rest) ? rest : undefined;
}

const PREFIXES = PREFIX.source.replace(/^\^\(\?:|\) $/g, "").split("|");

/** Splits a line such as "Skills: Scheduling, Forklift". */
export function readLabelledList(
  line: string,
): { kind: SectionKind; heading: string; listStart: number } | undefined {
  const match = /^\s{0,9}([^:]{3,40}):\s+(?=\S)/.exec(line);
  if (!match) return;
  const heading = match[1]!.trim();
  const name = knownName(heading.toLowerCase().replace(/\s+/g, " "));
  return name && BEFORE_LISTS.has(name)
    ? { kind: kinds.get(name)!, heading, listStart: match[0].length }
    : undefined;
}
