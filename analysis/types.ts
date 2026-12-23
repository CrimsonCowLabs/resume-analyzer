/** Everything derived from one Resume. It is plain data, safe to store as JSON. */
export type Analysis = {
  /** The version of the rules that made this Analysis. */
  rulesVersion: number;
  /** The size of each page as displayed, in points. */
  pages: PageSize[];
  /** The text in the PDF's internal order. Untrusted: never use it as markup. */
  extractedText: string;
  /**
   * False when the text is clearly in another language. The Parsed Profile may
   * then be wrong, and Findings that depend on English words are left out.
   */
  seemsEnglish: boolean;
  parsedProfile: ParsedProfile;
  /** Most severe first. */
  findings: Finding[];
};

/** The fields a Generic ATS would fill in from the Extracted Text. */
export type ParsedProfile = {
  contact: ContactDetails;
  /** In the order of the text, like every list here. */
  work: Job[];
  education: Education[];
  skills: KnownField[];
  /** The rest that has a heading we recognise, such as a summary. */
  otherSections: OtherSection[];
};

export type Job = {
  title: Field;
  employer: Field;
  startDate: Field;
  /** A word such as "Present" in a current job. */
  endDate: Field;
  /** Its lines, without any page headers and footers between them. */
  description: Field;
};

export type Education = {
  school: Field;
  degree: Field;
  /** One date or a period, as it is written. */
  dates: Field;
};

export type OtherSection = { heading: string; text: Field };

export type ContactDetails = {
  name: Field;
  email: Field;
  phone: Field;
  location: Field;
  /** Empty when they are missing. */
  links: KnownField[];
};

export type Field = KnownField | { status: "missing" };

/**
 * A value is always copied from the Extracted Text exactly as it is there, never
 * repaired. It is just as untrusted.
 */
export type KnownField =
  | { status: "found"; value: string }
  | {
      status: "uncertain";
      value: string;
      /** Why, as a sentence. */
      reason: string;
    };

export type PageSize = { width: number; height: number };

export type Severity = "critical" | "warning" | "note";

export type FindingType =
  | "no-readable-text"
  | "garbled-text"
  | "no-email"
  | "no-phone"
  | "no-name"
  | "no-section-heading"
  | "job-dates"
  | "reading-order"
  | "link-not-written-out"
  | "contact-in-margin"
  | "hidden-text"
  | "large-image"
  | "stray-characters";

export type Finding = {
  type: FindingType;
  severity: Severity;
  title: string;
  /** May quote the Resume, so it is as untrusted as the Extracted Text. */
  evidence: string;
  likelyCause: string;
  fix: string;
  location?: Location;
};

export type Location = {
  /** Counted from 1. */
  page: number;
  /** Left out when the Finding is about the whole page. */
  region?: Region;
};

/**
 * A rectangle on the page as displayed, measured from its top left corner. All
 * four values are fractions of the page's width or height.
 */
export type Region = { x: number; y: number; width: number; height: number };

export type Rejection =
  "not-a-pdf" | "damaged" | "password-protected" | "too-many-pages";

export type AnalysisResult =
  { ok: true; analysis: Analysis } | { ok: false; rejection: Rejection };
