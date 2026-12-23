/** Everything derived from one Resume. It is plain data, safe to store as JSON. */
export type Analysis = {
  /** The version of the rules that made this Analysis. */
  rulesVersion: number;
  /** The size of each page as displayed, in points. */
  pages: PageSize[];
  /** The text in the PDF's internal order. Untrusted: never use it as markup. */
  extractedText: string;
  parsedProfile: ParsedProfile;
  /** Most severe first. */
  findings: Finding[];
};

/** The fields a Generic ATS would fill in from the Extracted Text. */
export type ParsedProfile = { contact: ContactDetails };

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
  | "no-email"
  | "no-phone"
  | "no-name"
  | "link-not-written-out"
  | "contact-in-margin";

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
