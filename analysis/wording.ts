// How Findings quote and list what they are about.

/** Codes that stand for no letter or sign that others agree on. */
export const NO_MEANING = String.raw`\p{Co}\p{Cc}\uFFFD\uFFFE\uFFFF\u{FDD0}-\u{FDEF}`;
export const MEANINGLESS = new RegExp(`(?!\\s)[${NO_MEANING}]`, "gu");

/** Joins parts of a sentence with commas and an "and". */
export const list = (parts: string[]) =>
  parts.length < 2
    ? parts.join("")
    : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;

/**
 * Quotes text so that it can't upset the sentence around it. That leaves out
 * line breaks, codes that show as nothing, and those that turn text around.
 */
export function quote(text: string, longest: number): string {
  const safe = Array.from(
    text.replace(/\s+/g, " ").replace(MEANINGLESS, "□").replace(/\p{Cf}/gu, "").trim(),
  );
  return safe.length > longest
    ? `“${safe.slice(0, longest).join("").trim()}…”`
    : `“${safe.join("")}”`;
}

/** For a Finding that quotes a code without a meaning. */
export const EXPLAIN_SIGN = "A □ here is a code that stands for no ordinary character.";
