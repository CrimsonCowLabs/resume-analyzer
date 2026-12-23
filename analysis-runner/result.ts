import { z } from "zod";
import type {
  AnalysisResult,
  FindingType,
  Rejection,
  Severity,
} from "../analysis";

// Must accept everything an Analysis can hold. A value missing from a list here
// fails to compile, and a missing field makes uploads that have it fail.
type Each<T extends string> = { [Value in T]: Value };

const findingTypes: Each<FindingType> = {
  "no-readable-text": "no-readable-text",
  "garbled-text": "garbled-text",
  "no-email": "no-email",
  "no-phone": "no-phone",
  "no-name": "no-name",
  "no-section-heading": "no-section-heading",
  "job-dates": "job-dates",
  "reading-order": "reading-order",
  "link-not-written-out": "link-not-written-out",
  "contact-in-margin": "contact-in-margin",
  "hidden-text": "hidden-text",
  "large-image": "large-image",
  "stray-characters": "stray-characters",
};

const severities: Each<Severity> = {
  critical: "critical",
  warning: "warning",
  note: "note",
};

const rejections: Each<Rejection> = {
  "not-a-pdf": "not-a-pdf",
  damaged: "damaged",
  "password-protected": "password-protected",
  "too-many-pages": "too-many-pages",
};

const fraction = z.number().min(0).max(1);

const finding = z.strictObject({
  type: z.enum(findingTypes),
  severity: z.enum(severities),
  title: z.string(),
  evidence: z.string(),
  likelyCause: z.string(),
  fix: z.string(),
  location: z
    .strictObject({
      page: z.int().positive(),
      region: z
        .strictObject({
          x: fraction,
          y: fraction,
          width: fraction,
          height: fraction,
        })
        .optional(),
    })
    .optional(),
});

const foundField = z.strictObject({
  status: z.literal("found"),
  value: z.string(),
});
const uncertainField = z.strictObject({
  status: z.literal("uncertain"),
  value: z.string(),
  reason: z.string(),
});
const field = z.discriminatedUnion("status", [
  foundField,
  uncertainField,
  z.strictObject({ status: z.literal("missing") }),
]);
const knownField = z.discriminatedUnion("status", [foundField, uncertainField]);

const parsedProfile = z.strictObject({
  contact: z.strictObject({
    name: field,
    email: field,
    phone: field,
    location: field,
    links: z.array(knownField),
  }),
  work: z.array(
    z.strictObject({
      title: field,
      employer: field,
      startDate: field,
      endDate: field,
      description: field,
    }),
  ),
  education: z.array(
    z.strictObject({ school: field, degree: field, dates: field }),
  ),
  skills: z.array(knownField),
  otherSections: z.array(z.strictObject({ heading: z.string(), text: field })),
});

const analysisResult = z.discriminatedUnion("ok", [
  z.strictObject({
    ok: z.literal(true),
    analysis: z.strictObject({
      rulesVersion: z.int().positive(),
      pages: z.array(
        z.strictObject({
          width: z.number().nonnegative(),
          height: z.number().nonnegative(),
        }),
      ),
      extractedText: z.string(),
      seemsEnglish: z.boolean(),
      parsedProfile,
      findings: z.array(finding),
    }),
  }),
  z.strictObject({
    ok: z.literal(false),
    rejection: z.enum(rejections),
  }),
]);

/**
 * Checks what the separate process sent, or returns null. A hostile PDF may have
 * taken that process over, so its word isn't enough.
 */
export function parseResult(json: string): AnalysisResult | null {
  try {
    return analysisResult.parse(JSON.parse(json));
  } catch {
    // The error isn't passed on, because it can quote the Resume.
    return null;
  }
}
