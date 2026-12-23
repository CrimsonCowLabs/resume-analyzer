// Finds dates as resumes write them. Nothing is worked out from a date except
// whether it is clear, so what is shown is always what was written.

// The text is untrusted, so every pattern that searches it has a limit on what it
// repeats.

export type DateText = {
  start: number;
  end: number;
  value: string;
  /** Why it isn't clear, as a sentence. */
  problem?: string;
};

export type DateSpan = {
  start: number;
  end: number;
  from: DateText;
  to?: DateText;
  /** All of it, as it is written. */
  text: string;
  /** Whether it is written as a period, even one without an end. */
  isRange: boolean;
  /** Whether it says "since", and so goes on. */
  isSince: boolean;
};

const SPACE = String.raw`[^\S\n]`;
const DASH = String.raw`[-\u2010-\u2015\u2212~]`;
const MONTH =
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const YEAR = String.raw`(?:19|20)\d\d`;
const SHORT_YEAR = String.raw`['’‘]\d\d`;
const ANY_YEAR = `(?:${YEAR}|${SHORT_YEAR})`;
const DAY = String.raw`\d{1,2}(?:st|nd|rd|th)?`;

/** Dates that are clear enough to stand alone, the longest first. */
const DATES = [
  String.raw`${YEAR}[-/.]\d\d[-/.]\d\d`,
  String.raw`\d{1,2}[-/.]\d{1,2}[-/.](?:${YEAR}|\d\d)`,
  String.raw`${DAY}${SPACE}${MONTH}\.?,?${SPACE}${ANY_YEAR}`,
  String.raw`${MONTH}\.?${SPACE}${DAY},?${SPACE}${YEAR}`,
  String.raw`${MONTH}\.?[,/-]?${SPACE}?${ANY_YEAR}`,
  String.raw`\d{1,2}${SPACE}?[-/.]${SPACE}?${YEAR}`,
  // Not the start of a whole date, such as 2019-05-01.
  String.raw`${YEAR}[-/.](?:0[1-9]|1[0-2])(?![-/.]\d\d(?!\d))`,
  String.raw`(?:spring|summer|autumn|fall|winter|q[1-4]),?${SPACE}${ANY_YEAR}`,
  YEAR,
].join("|");

/** Those that only a period around them shows to be dates. */
const PARTIAL_DATES = [
  String.raw`${MONTH}\.?${SPACE}\d\d`,
  String.raw`\d{1,2}/\d\d`,
  SHORT_YEAR,
  String.raw`${MONTH}\.?`,
].join("|");

const BEFORE = String.raw`(?<![\p{L}\p{N}]|\p{N}[-/.])`;
const AFTER = String.raw`(?![\p{L}\p{N}]|[-/.]\p{N})`;
/** A dash can come right after a date, so a period needs less room. */
const APART = String.raw`(?![\p{L}\p{N}])`;
const NOW =
  "(?:present|presently|current|currently|now|today|ongoing|date|to present|to date)";
// The end of a line can come before or after it.
const TO = String.raw`\s{0,3}(?:${DASH}|(?<=\s)(?:to|until|till|through|thru)(?=\s))\s{0,3}`;

const SPANS = new RegExp(
  [
    String.raw`${BEFORE}(?<from>${DATES}|${PARTIAL_DATES})${APART}${TO}(?<to>(?:${DATES}|${PARTIAL_DATES}|${NOW}|\d\d)${AFTER})`,
    String.raw`${BEFORE}(?<open>${DATES})${APART}${SPACE}{0,3}${DASH}(?=${SPACE}{0,3}(?:\n|$))`,
    String.raw`${BEFORE}since${SPACE}(?<since>${DATES})${AFTER}`,
    String.raw`${BEFORE}(?<single>${DATES})${AFTER}`,
  ].join("|"),
  "giu",
);

/** Every date and period in some text, in order. */
export function findDates(text: string): DateSpan[] {
  return [...text.matchAll(SPANS)].flatMap((match): DateSpan[] => {
    const { from, to, open, since, single } = match.groups!;
    const start = match.index;
    const end = start + match[0].length;
    if (from && to) return range(start, from, to, match[0]);
    const value = (open ?? since ?? single)!;
    const at = start + match[0].indexOf(value);
    const isRange = !single;
    return [
      { start, end, text: match[0], from: toDate(value, at, isRange), isRange, isSince: Boolean(since) },
    ];
  });
}

function range(start: number, from: string, to: string, text: string): DateSpan[] {
  const end = start + text.length;
  // "may to march" are ordinary words, unlike "May to March".
  if ([from, to].some((date) => ONLY_MONTH.test(date) && /^\p{Ll}/u.test(date))) {
    return [];
  }
  const first = toDate(from, start, true);
  const last = NOW_ONLY.test(to)
    ? { start: end - to.length, end, value: to }
    : toDate(to, end - to.length, true);
  if (!first.problem && !last.problem && isBefore(to, from)) {
    first.problem = last.problem = "The end is before the start.";
  }
  return [{ start, end, text, from: first, to: last, isRange: true, isSince: false }];
}

const ONLY_MONTH = new RegExp(`^${MONTH}\\.?$`, "i");
const NOW_ONLY = new RegExp(`^${NOW}$`, "i");

function toDate(value: string, start: number, isInRange: boolean): DateText {
  return { start, end: start + value.length, value, problem: problemWith(value, isInRange) };
}

function problemWith(value: string, isInRange: boolean): string | undefined {
  if (ONLY_MONTH.test(value)) return "It has no year of its own.";
  const year = new RegExp(YEAR).exec(value)?.[0];
  if (!year) {
    return /^\p{L}+\.? \d\d$/u.test(value)
      ? "Its number could be a day or a year with only two digits."
      : "Its year has only two digits.";
  }
  const numbers = (value.match(/\d+/g) ?? []).map(Number);
  if (/\p{L}/u.test(value)) return;
  if (numbers.length === 3) {
    // The year comes first in 2019-03-04, and then the order is clear.
    const isYearFirst = value.startsWith(year);
    const [a = 0, b = 0] = isYearFirst ? numbers.slice(1) : numbers;
    const isPossible = (month: number, day: number) =>
      month >= 1 && month <= 12 && day >= 1 && day <= 31;
    if (isYearFirst ? !isPossible(a, b) : !isPossible(a, b) && !isPossible(b, a)) {
      return "It isn’t a real date.";
    }
    if (!isYearFirst && a !== b && isPossible(a, b) && isPossible(b, a)) {
      return "It could be read with the day or the month first.";
    }
  } else if (numbers.length === 2) {
    if (value.startsWith(year)) {
      // "2010-12" is December 2010 or two years.
      return !isInRange && numbers[1]! > Number(year) % 100
        ? "It could be a month or a period of years."
        : undefined;
    }
    if (numbers[0]! < 1 || numbers[0]! > 12) return "It isn’t a real date.";
  }
}

/** Whether one date is certainly before another. */
function isBefore(a: string, b: string): boolean {
  const [first, second] = [yearAndMonth(a), yearAndMonth(b)];
  if (first.year !== second.year) return first.year < second.year;
  return (
    first.month !== undefined &&
    second.month !== undefined &&
    first.month < second.month
  );
}

const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");

function yearAndMonth(value: string): { year: number; month?: number } {
  const year = Number(new RegExp(YEAR).exec(value)?.[0]);
  const word = /\p{L}{3}/u.exec(value.replace(/^\d+(?:st|nd|rd|th)/i, ""))?.[0];
  if (word) {
    const index = MONTHS.indexOf(word.toLowerCase());
    return index < 0 ? { year } : { year, month: index + 1 };
  }
  if (/\p{L}/u.test(value)) return { year };
  const numbers = (value.match(/\d+/g) ?? []).map(Number);
  if (numbers.length === 2) {
    return { year, month: numbers[0] === year ? numbers[1] : numbers[0] };
  }
  if (numbers.length < 3) return { year };
  const [a, b] = numbers[0] === year ? [numbers[1]!, 0] : [numbers[0]!, numbers[1]!];
  // Only a day can be over 12, and dates that stay unclear don't get here.
  return { year, month: a > 12 ? b : a };
}
