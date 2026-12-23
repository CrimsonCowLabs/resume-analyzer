// Tells whether a resume is in English, because the Parsed Profile looks for
// English words. It counts the small words that every sentence needs, which
// names and technical terms don't have.

const words = (list: string) => new Set(list.trim().split(/\s+/));

const ENGLISH = words(`
  the and of to for with on at by from as is was an or this that my our i we their
  were have has which using into across
`);

// Those that English resumes use too are left out, such as "in", "die", "pro",
// "av", "mit" and "com".
const OTHERS = words(`
  por para una con y en que como desde
  les et dans une avec aux pour chez
  und das für im zur bei eine einer zum
  em ao uma pela pelo nel nella che
  het een voor met bij naar aan
  och att för på til og som ved
  dla oraz się ze
  ve ile bir için untuk dengan pada
  și cu din pentru ja sekä és egy của và
`);

/** These are part of names in English resumes too, such as "Los Angeles". */
const IN_NAMES = words("de la el los las del le du des au der von den di da dos della van");

/** Section headings that show the language of a resume with few sentences. */
const HEADINGS =
  /^[^\S\n]{0,9}(?:experiencia(?: (?:laboral|profesional))?|educación|formación(?: académica)?|habilidades|expérience(?:s)?(?: professionnelles?)?|formations?|compétences|berufserfahrung|ausbildung|kenntnisse|fähigkeiten|esperienza(?: professionale| lavorativa)?|istruzione|formazione|competenze|experiência(?: profissional)?|educação|formação(?: acadêmica| académica)?|competências|werkervaring|opleiding(?:en)?|vaardigheden|arbetslivserfarenhet|utbildning|doświadczenie(?: zawodowe)?|wykształcenie|umiejętności)[^\S\n]?:?[^\S\n]{0,9}$/gimu;

/** Letters of scripts that English isn't written in. */
const OTHER_SCRIPT = /[^\P{L}\p{Script=Latin}]/gu;
const DENSE_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu;
/** Each letter of these says about as much as this many of ours. */
const DENSITY = 3;

const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;

/** Only a clear case counts as another language, because most aren't one. */
export function seemsEnglish(text: string): boolean {
  const dense = count(text, DENSE_SCRIPT);
  const other = count(text, OTHER_SCRIPT) + dense * (DENSITY - 1);
  const latin = count(text, /\p{Script=Latin}/gu);
  if (other >= 20 && other > latin) return false;

  let english = 0;
  let foreign = 0;
  const kinds = new Set<string>();
  for (const [word] of text.toLowerCase().matchAll(/[\p{L}\p{M}]+/gu)) {
    if (ENGLISH.has(word)) english++;
    if (OTHERS.has(word)) kinds.add(word);
    if (OTHERS.has(word) || IN_NAMES.has(word)) foreign++;
  }
  if (count(text, HEADINGS) >= 2 && foreign >= english) return false;
  return !(foreign >= 5 && kinds.size >= 2 && foreign > 2 * english);
}
