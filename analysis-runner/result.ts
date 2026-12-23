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

const findingTypes: Each<FindingType> = { "no-email": "no-email" };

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
