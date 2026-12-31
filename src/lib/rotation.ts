// lib/rotation.ts
// FORK-ONLY (2026-11-14, owner request).
//
// The Rotation property of an Incremental Rem, read as plain language.
//
// Two families of rule:
//
//  - INTERVALS, counted from the day of the review, as Rotation always worked:
//    "5", "5 days", "2 weeks", "6 months", "1 week 2 days", "daily", "weekly", "0" (always due).
//
//  - CALENDAR rules, which name the days an item comes back on:
//    "sunday", "mon, wed, fri", "weekdays", "weekends", "every 2 weeks on monday",
//    "every other friday", "1st", "every 1st of the month", "1st and 15th",
//    "last day of the month", "first saturday of the month", "last friday", "first weekend of
//    the month" (2026-12-30, owner request; both its days, or its first with "once"),
//    "last weekday of the month", "every 3 months on the 1st", "3 march".
//    The next date is the first such day AFTER the day of the review.
//
//  - Since 2026-11-21 (owner request), weekdays COUNTED and ONCE PER PERIOD:
//    "every 4 weekdays" (four weekdays after the review), "once a week on weekdays" (a week
//    after the review, or the next weekday after that), "once a week on weekends" and "once
//    on a weekend" (one day each weekend, its first). A weekend is BOTH days unless the text
//    says "once" (owner: "weekends means both days, if I want sat or sun only they should say
//    sat or sun or once on a weekend") — "every weekend", "every 2 weeks on weekends", "every
//    other weekend" are Saturday and Sunday. "Once" is never dropped: with a length and days of
//    the week it is the length, then the first of those days ("once a fortnight on tue or
//    thu"); with several days in each week, month or year and nothing to make them one
//    ("Weekdays once", "once a month on the 1st and 15th") the text is not understood.
//
// A calendar rule that skips ("every 2 weeks …", "every 3 months …") keeps its rhythm: the
// weeks or months it lands on are counted from the item's current due date, so a late review
// does not shift the series (due Mon 2 Nov, reviewed Wed 4 Nov, "every 2 weeks on monday"
// -> Mon 16 Nov). When the due date is not a day the rule could have produced — the rule was
// just written — there is no rhythm to keep and the series starts at the next matching day.
// A day picked once is no new start: the weeks count on from the date the item had before it (rhythmDate, 2026-12-30).
//
// Which two days make the weekend — and so which five are "weekdays" — is the setting
// "Weekend Days" (2026-11-21, owner request): Saturday and Sunday by default, or Friday and
// Saturday. Callers read it and pass it as `{ weekend }` to parseRotation and describeRotation.
//
// Pure: no SDK, no storage, dates passed in. `rotation.test.ts` runs under plain Node.

import parseDuration from 'parse-duration';

const MS_PER_DAY = 86_400_000;
/** An interval longer than this (100 years) is a typo, not a schedule. */
const MAX_INTERVAL_DAYS = 36_500;
/**
 * How far ahead a calendar rule is searched for its next day: 41 years. The rarest day a
 * rule can name is a 29 February on a given weekday ("fifth monday of february"), which
 * comes round within 40 years; everything else is found in days or months.
 */
const MAX_SCAN_DAYS = 15_000;
/**
 * The longest skip a calendar rule may have ("every N weeks on …", "every N months on …"):
 * ten years. Longer is a typo, and it keeps one whole period well inside the search above.
 */
const MAX_SKIP_WEEKS = 520;
const MAX_SKIP_MONTHS = 120;

/** `penultimate`: the one before the last ("second last friday", "second to last weekday"). */
export type DayOrdinal = 1 | 2 | 3 | 4 | 5 | 'last' | 'penultimate';

export type MonthDaySpec =
  /** A day of the month. A day the month does not have (the 31st in April) means its last day. */
  | { on: 'date'; day: number | 'last' }
  /**
   * The nth (or last) weekday of the month. `asClass`: the weekdays are one group — "first
   * weekday" is the first day that is any of the weekdays (Mon–Fri; Sun–Thu with a Friday and
   * Saturday weekend), not the first Monday, first Tuesday, ….
   */
  | { on: 'weekday'; ordinal: DayOrdinal; weekdays: number[]; asClass: boolean }
  /**
   * FORK (2026-12-30, owner request): the month's nth (or last) weekend. Both its days, `days` as the setting has them;
   * with `once` ("once on the first weekend of the month") the first of them. Only the month's own days make its
   * weekends: one that starts on a Sunday has that Sunday alone as its first (owner: "make it count the sunday as the
   * first weekend if the month start on a sunday"), and one that ends on a Saturday that Saturday as its last.
   */
  | { on: 'weekend'; ordinal: DayOrdinal; days: number[]; once?: true };

export type RotationRule =
  /** Nothing written, or "default": the scheduler decides. */
  | { kind: 'none' }
  /** Written, and not understood. The scheduler decides, and the UI says so. */
  | { kind: 'invalid'; text: string }
  /** N days after the review. 0 = due again today, i.e. always due. May be fractional (1.5 weeks). */
  | { kind: 'interval'; days: number; label: string }
  /** N calendar months after the review ("2 months", "yearly" = 12). */
  | { kind: 'months'; months: number }
  /**
   * The listed weekdays (0 = Sunday), every N weeks. `weekend` (2026-11-21): the rule is one
   * day per weekend ("once a week on weekends", "once every other weekend") — `weekdays` then
   * holds the weekend's first day alone, and the description says so.
   */
  | { kind: 'weekly'; everyWeeks: number; weekdays: number[]; weekend?: true }
  /** FORK (2026-11-21): N of the listed days after the review — "every 4 weekdays". */
  | { kind: 'workdays'; n: number; weekdays: number[] }
  /**
   * FORK (2026-11-21): N days (or N months) after the review, or the first of the listed days
   * after that — "once a week on weekdays", "once a month on weekends".
   */
  | { kind: 'intervalOn'; days: number; months: number; weekdays: number[] }
  /** The listed days of the month, every N months. */
  | { kind: 'monthly'; everyMonths: number; days: MonthDaySpec[] }
  /** Days of named months, every year: fixed dates and/or the nth weekday of a month. */
  | { kind: 'yearly'; dates: { month: number; spec: MonthDaySpec }[] };

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

/**
 * A lookup table with NO prototype. The lexer asks `word in TABLE` for whatever was typed,
 * and on a plain object that is also true for `constructor`, `__proto__`, `valueOf`, … —
 * which read as a weekday, threw, or never returned (review, 2026-11-15).
 */
const table = <T>(entries: Record<string, T> = {}): Record<string, T> =>
  Object.assign(Object.create(null) as Record<string, T>, entries);

const WEEKDAYS: Record<string, number> = table();
[
  ['sunday', 'sun', 'sundays', 'suns'],
  ['monday', 'mon', 'mondays', 'mons'],
  ['tuesday', 'tue', 'tues', 'tuesdays'],
  ['wednesday', 'wed', 'weds', 'wednesdays'],
  ['thursday', 'thu', 'thur', 'thurs', 'thursdays'],
  ['friday', 'fri', 'fridays'],
  ['saturday', 'sat', 'saturdays', 'sats'],
].forEach((names, d) => names.forEach((n) => (WEEKDAYS[n] = d)));

const MONTHS: Record<string, number> = table();
[
  ['january', 'jan'],
  ['february', 'feb'],
  ['march', 'mar'],
  ['april', 'apr'],
  ['may'],
  ['june', 'jun'],
  ['july', 'jul'],
  ['august', 'aug'],
  ['september', 'sep', 'sept'],
  ['october', 'oct'],
  ['november', 'nov'],
  ['december', 'dec'],
].forEach((names, m) => names.forEach((n) => (MONTHS[n] = m)));

const ORDINAL_WORDS: Record<string, DayOrdinal> = table<DayOrdinal>({
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  last: 'last',
  final: 'last',
  penultimate: 'penultimate',
});

const NUMBER_WORDS: Record<string, number> = table({
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
});

type Unit = 'day' | 'week' | 'month';
/** unit word -> [unit, how many of it] */
const UNITS: Record<string, [Unit, number]> = table<[Unit, number]>({
  d: ['day', 1],
  day: ['day', 1],
  days: ['day', 1],
  w: ['week', 1],
  wk: ['week', 1],
  wks: ['week', 1],
  week: ['week', 1],
  weeks: ['week', 1],
  fortnight: ['week', 2],
  fortnights: ['week', 2],
  mo: ['month', 1],
  mos: ['month', 1],
  mth: ['month', 1],
  mths: ['month', 1],
  month: ['month', 1],
  months: ['month', 1],
  quarter: ['month', 3],
  quarters: ['month', 3],
  y: ['month', 12],
  yr: ['month', 12],
  yrs: ['month', 12],
  year: ['month', 12],
  years: ['month', 12],
});

const ADVERBS: Record<string, [Unit, number]> = table<[Unit, number]>({
  daily: ['day', 1],
  everyday: ['day', 1],
  weekly: ['week', 1],
  biweekly: ['week', 2],
  fortnightly: ['week', 2],
  monthly: ['month', 1],
  bimonthly: ['month', 2],
  quarterly: ['month', 3],
  yearly: ['month', 12],
  annually: ['month', 12],
  annual: ['month', 12],
});

/** The words parse-duration understands, so that nothing else reaches it. */
const DURATION_UNIT =
  'ns|nanoseconds?|μs|µs|us|microseconds?|ms|milliseconds?|s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?|d|days?|w|wks?|weeks?|mo|mth|mths|months?|y|yrs?|years?';
/** A number as a duration may write it: "5", "1.5", ".5". */
const DURATION_NUM = '(?:\\d+(?:\\.\\d+)?|\\.\\d+)';
/** A decimal comma — only directly before a duration unit, where it can be nothing else. */
const DECIMAL_COMMA = new RegExp(`(\\d),(\\d{1,2})(?=\\s*(?:${DURATION_UNIT})\\b)`, 'g');
/** "1,000", "12,500": digit groups. */
const THOUSANDS = /(^|[^\d.,])(\d{1,3}(?:,\d{3})+)(?![\d,.])/g;

/** Words that carry no meaning of their own here. */
// FORK (2026-11-21): "once" is a word of its own now — "once a week on weekdays".
const FILLERS = new Set(['on', 'at', 'in', 'a', 'an', 'per', 'next', 'this', 'coming', 'and', 'or', 'only']);
const RANGE_WORDS = new Set(['to', 'through', 'thru', 'until', 'till']);

/**
 * FORK (2026-11-21, owner request): the two days of the weekend — the setting "Weekend Days"
 * (`rotation-weekend` in lib/consts.ts). The weekdays are the other five.
 */
export type WeekendDays = 'saturday-sunday' | 'friday-saturday';
export interface RotationOptions {
  /** Saturday and Sunday when not given (or not one of the two). */
  weekend?: WeekendDays | string | null;
}
interface WeekClasses {
  weekdays: number[];
  weekend: number[];
}
const WEEK_CLASSES: Record<WeekendDays, WeekClasses> = {
  'saturday-sunday': { weekdays: [1, 2, 3, 4, 5], weekend: [6, 0] },
  'friday-saturday': { weekdays: [0, 1, 2, 3, 4], weekend: [5, 6] },
};
const weekClasses = (options?: RotationOptions): WeekClasses =>
  WEEK_CLASSES[options?.weekend === 'friday-saturday' ? 'friday-saturday' : 'saturday-sunday'];

type Tok =
  | { t: 'every' }
  | { t: 'other' }
  | { t: 'the' }
  | { t: 'of' }
  | { t: 'range' }
  | { t: 'num'; n: number }
  | { t: 'unit'; unit: Unit; mult: number }
  | { t: 'dayword' }
  | { t: 'adv'; unit: Unit; n: number }
  | { t: 'wd'; d: number }
  | { t: 'class'; days: number[]; which: 'weekdays' | 'weekend'; oneDay?: true }
  | { t: 'once' }
  | { t: 'ord'; n: DayOrdinal | number }
  | { t: 'lastday' }
  | { t: 'month'; m: number }
  | { t: 'unknown' };

function normalise(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‐-―−]/g, '-')
    // "second last friday", "second-to-last", "2nd last", "next to last": the one before the last. (2026-12-28)
    // Before the commas and "&" go, or "2nd & last friday" is one of them; and "third last" is none the rules have.
    .replace(/\b(?:second|2nd|next)[\s-]+(?:to[\s-]+)?(?:the\s+)?last\b/g, 'penultimate')
    .replace(/\b(?:third|3rd|fourth|4th|fifth|5th)[\s-]+(?:to[\s-]+)?(?:the\s+)?last\b/g, 'nthlast')
    // A comma between digits can be three things, and only two of them are certain: digit
    // groups ("1,000 days") and a decimal comma in front of a unit ("1,5 weeks"). Anything
    // else — "1,15", "10,5" — is left a separator, and the text is then not understood
    // rather than guessed at (review, 2026-11-15: "1,15" was read as 1.15 days and
    // "1,000 days" as one day).
    .replace(THOUSANDS, (_m, before: string, digits: string) => before + digits.replace(/,/g, ''))
    .replace(DECIMAL_COMMA, '$1.$2')
    .replace(/[,;]+/g, ' ')
    .replace(/\.(?!\d)/g, ' ') // a full stop that is not a decimal point
    .replace(/\s*[&+/]\s*/g, ' ')
    .replace(/\bbi-?weekly\b/g, 'biweekly')
    .replace(/\bbi-?monthly\b/g, 'bimonthly')
    .replace(/\bevery\s?day\b/g, 'daily')
    .replace(/\b(?:work(?:ing)?|business|week)[\s-]?days?\b/g, 'weekdays')
    .replace(/\bweek[\s-]?ends?[\s-]+days?\b/g, 'weekendday') // one day of it; (2026-12-30) a word of its own
    .replace(/\bweek[\s-]?ends?\b/g, 'weekends') // before the next, or "first week-end of the month" ends it
    .replace(/\b(?:end[\s-]of[\s-](?:the[\s-]|each[\s-]|every[\s-])?month|month[\s-]end|eom)\b/g, 'lastday')
    .replace(/(\d)\s+(st|nd|rd|th)\b/g, '$1$2')
    .replace(/([a-z])\s*-\s*([a-z])/g, '$1 to $2') // "mon-fri"
    .replace(/\s+/g, ' ')
    .trim();
}

function lex(normalised: string, classes: WeekClasses): Tok[] {
  const out: Tok[] = [];
  for (const word of normalised.split(' ')) {
    if (!word) continue;
    if (word === 'every' || word === 'each' || word === 'all') out.push({ t: 'every' });
    else if (word === 'other' || word === 'alternate' || word === 'alternating') out.push({ t: 'other' });
    else if (word === 'the') out.push({ t: 'the' });
    else if (word === 'of') out.push({ t: 'of' });
    else if (FILLERS.has(word)) continue;
    else if (RANGE_WORDS.has(word)) out.push({ t: 'range' });
    else if (word === 'day' || word === 'days') out.push({ t: 'dayword' });
    else if (word === 'lastday') out.push({ t: 'lastday' });
    else if (word === 'once') out.push({ t: 'once' });
    else if (word === 'weekdays' || word === 'weekday') out.push({ t: 'class', days: classes.weekdays, which: 'weekdays' });
    else if (word === 'weekends' || word === 'weekend') out.push({ t: 'class', days: classes.weekend, which: 'weekend' });
    else if (word === 'weekendday') out.push({ t: 'class', days: classes.weekend, which: 'weekend', oneDay: true });
    else if (word in WEEKDAYS) out.push({ t: 'wd', d: WEEKDAYS[word] });
    else if (word in MONTHS) out.push({ t: 'month', m: MONTHS[word] });
    else if (word in ORDINAL_WORDS) out.push({ t: 'ord', n: ORDINAL_WORDS[word] });
    else if (word in NUMBER_WORDS) out.push({ t: 'num', n: NUMBER_WORDS[word] });
    else if (word in ADVERBS) out.push({ t: 'adv', unit: ADVERBS[word][0], n: ADVERBS[word][1] });
    else if (word in UNITS) out.push({ t: 'unit', unit: UNITS[word][0], mult: UNITS[word][1] });
    else {
      const ordinal = /^(\d{1,2})(?:st|nd|rd|th)$/.exec(word);
      const numberWithUnit = /^(\d+(?:\.\d+)?)([a-z]+)$/.exec(word);
      if (ordinal) out.push({ t: 'ord', n: Number(ordinal[1]) });
      else if (/^\d+(?:\.\d+)?$/.test(word)) out.push({ t: 'num', n: Number(word) });
      else if (numberWithUnit && numberWithUnit[2] in UNITS) {
        const [unit, mult] = UNITS[numberWithUnit[2]];
        out.push({ t: 'num', n: Number(numberWithUnit[1]) }, { t: 'unit', unit, mult });
      } else out.push({ t: 'unknown' });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

/** One or more number+unit pairs written together: "5d", "1.5w", "1w2d", "1d12h", ".5w". */
const DURATION_NUMBER_WITH_UNIT = new RegExp(`^(?:${DURATION_NUM}(?:${DURATION_UNIT}))+$`);
const DURATION_UNIT_ALONE = new RegExp(`^(?:${DURATION_UNIT})$`);
const DURATION_NUMBER = new RegExp(`^${DURATION_NUM}$`);
/** "a week", "two weeks": a number written as a word, directly before a duration unit. */
const DURATION_WORD_NUMBER = new RegExp(
  `\\b(a|an|${Object.keys(NUMBER_WORDS).join('|')})\\s+(?=(?:${DURATION_UNIT})\\b)`,
  'g'
);

/**
 * The text as the duration reader is asked it: no leading "every", no "and", and numbers
 * written as words turned into digits where a unit follows ("a week and two days" ->
 * "1 week 2 days").
 */
function durationText(normalised: string): string {
  return normalised
    .replace(/^(?:every|each)\s+/, '')
    .replace(/\band\b/g, ' ')
    .replace(DURATION_WORD_NUMBER, (_m, word: string) => `${word === 'a' || word === 'an' ? 1 : NUMBER_WORDS[word]} `)
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * A plain duration — "5", "2 weeks 3 days", "1.5 weeks" — as days, or null.
 *
 * parse-duration itself is far too forgiving to be asked directly: it reads "2 weeks on
 * mnday" as 14 days and "hello 5" as 5, i.e. it would turn a typo into a schedule without a
 * word. So the text must consist of numbers and duration units and nothing else, and a
 * number without a unit is accepted only when it is the whole text (a bare number = days).
 */
function strictDurationDays(normalised: string): number | null {
  const words = normalised.split(' ').filter(Boolean);
  if (words.length === 0) return null;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (DURATION_NUMBER_WITH_UNIT.test(w)) continue;
    if (DURATION_NUMBER.test(w)) {
      if (words.length === 1) continue;
      if (i + 1 < words.length && DURATION_UNIT_ALONE.test(words[i + 1])) {
        i++;
        continue;
      }
    }
    return null;
  }
  const days = parseDuration(normalised, 'd');
  if (days == null || !Number.isFinite(days)) return null;
  return days;
}

/**
 * (2026-12-28) "3 days a week", "2 per week", "3/month", "a day a week": how OFTEN, not how long. Read as a length, "2 per
 * week" was every two weeks. "a week and a day" is none of them: an "a" must follow the first number at once.
 */
const HOW_OFTEN = new RegExp(
  `(?:\\d|\\b(?:an?|${Object.keys(NUMBER_WORDS).join('|')})\\b)\\s*(?:days?|weeks?|months?)?\\s*(?:/|\\bper\\b|\\ban?\\b)\\s*(?:day|week|fortnight|month|quarter|year)\\b`
);
/** One of them says the same as "once": "1 per week", "a day a week". */
const ONCE_PER = /\b(?:1|one|an?)\s*(?:day)?\s*(?:\/|\bper\b|\ban?\b)\s*(day|week|fortnight|month|quarter|year)\b/g;
/** (2026-12-28) "1y6m": the duration reader's "m" is minutes, and no rotation is meant in minutes. */
const BARE_M = /\d\s*m\b/;

function intervalRule(days: number, label: string, text: string): RotationRule {
  // A rotation is stored as a day, so anything finer than a day would be a lie about when the
  // item returns. Exactly 0 is allowed: "due today", i.e. always due (owner decision, 2026-08-14).
  if (days < 0 || (days > 0 && days < 1) || days > MAX_INTERVAL_DAYS) return { kind: 'invalid', text };
  return { kind: 'interval', days, label };
}

function plural(n: number, word: string): string {
  return n === 1 ? `every ${word}` : `every ${n} ${word}s`;
}

/**
 * Reads a Rotation text. Never throws; what it cannot read comes back as `invalid`.
 * `options.weekend`: which days "weekends" and "weekdays" are (the setting "Weekend Days").
 */
export function parseRotation(raw: string | undefined | null, options?: RotationOptions): RotationRule {
  const text = (raw ?? '').trim();
  if (!text || /^(default|none|no|off|-)$/i.test(text)) return { kind: 'none' };
  const invalid: RotationRule = { kind: 'invalid', text };
  const lower = text.normalize('NFKC').toLowerCase().replace(ONCE_PER, 'once a $1');
  if (HOW_OFTEN.test(lower) || BARE_M.test(lower)) return invalid;
  const normalised = normalise(lower);
  if (!normalised) return invalid;
  if (normalised === 'always due') return intervalRule(0, 'always due', text); // as "0" is shown

  // "day" on its own, like "week", "month" and "year" on theirs. (The lexer keeps the word
  // for "last day", "day 15" and "every 2nd day", so it is answered here.)
  if (normalised === 'day') return intervalRule(1, plural(1, 'day'), text);

  const calendar = parseCalendar(lex(normalised, weekClasses(options)), text);
  if (calendar) return calendar;

  // Not calendar language: a plain duration, with or without a leading "every".
  const duration = durationText(normalised);
  const days = strictDurationDays(duration);
  if (days === null) return invalid;
  const label =
    days === 0
      ? 'always due'
      : DURATION_NUMBER.test(duration)
      ? plural(days, 'day')
      : `every ${duration}`;
  return intervalRule(days, label, text);
}

/** The calendar grammar. Null when the tokens are not (all) calendar language. */
function parseCalendar(toks: Tok[], text: string): RotationRule | null {
  const rule = readCalendar(toks, text);
  // FORK (2026-11-21, the owner's "Weekdays once"): "once" is never dropped. A rule that still
  // names several days in each of its weeks, months or years — "Weekdays once", "once on mon
  // and fri", "once a month on the 1st and 15th" — contradicts it, so the text is not
  // understood. Until then such a text was read as if "once" were not there (every weekday,
  // both days, …), and nothing said so.
  if (rule && rule.kind !== 'invalid' && toks.some((t) => t.t === 'once') && daysPerPeriod(rule) > 1) {
    return { kind: 'invalid', text };
  }
  return rule;
}

/** How many days a rule names in each of its periods: a week (or N), a month (or N), a year. */
function daysPerPeriod(rule: RotationRule): number {
  const specDays = (spec: MonthDaySpec) =>
    spec.on === 'date' ? 1 : spec.on === 'weekend' ? (spec.once ? 1 : 2) : spec.asClass ? 1 : spec.weekdays.length;
  switch (rule.kind) {
    case 'weekly':
      return rule.weekend ? 1 : rule.weekdays.length;
    case 'monthly':
      return rule.days.reduce((n, spec) => n + specDays(spec), 0);
    case 'yearly':
      return rule.dates.reduce((n, { spec }) => n + specDays(spec), 0);
    default:
      return 1;
  }
}

function readCalendar(toks: Tok[], text: string): RotationRule | null {
  if (toks.length === 0 || toks.some((t) => t.t === 'unknown')) return null;

  let every = false;
  let everyOther = false;
  let sawMonthWord = false;
  let interval: { n: number; unit: Unit } | null = null;
  let conflict = false;
  const weekdays: number[] = [];
  let weekdayClass = false;
  let namedWeekday = false;
  const wdOrdinals: DayOrdinal[] = [];
  const monthDays: (number | 'last')[] = [];
  const yearDates: { month: number; day: number | 'last' }[] = [];
  const monthsFilter: number[] = [];
  // FORK (2026-12-30): "first monday of january" stands complete, and what follows it is another day, with a month of its own
  // ("… and last monday of july"): both days were taken for both months, four a year in the place of two.
  interface NthDays { ordinals: DayOrdinal[]; weekdays: number[]; classToks: typeof classToks; weekdayClass: boolean; namedWeekday: boolean }
  const nthOfMonth: { month: number; days: NthDays }[] = [];
  let monthNamed = false;
  // FORK (2026-11-21): "once …", "every 4 weekdays", and the class tokens as written.
  let once = false;
  let classCount: number | null = null;
  const classToks: { days: number[]; which: 'weekdays' | 'weekend'; oneDay?: true }[] = [];

  const setEvery = (n: number, unit: Unit) => {
    if (interval && (interval.n !== n || interval.unit !== unit)) conflict = true;
    interval = { n, unit };
  };
  const addWeekday = (d: number) => {
    if (!weekdays.includes(d)) weekdays.push(d);
  };
  const asMonthDay = (n: DayOrdinal | number): number | 'last' | null =>
    n === 'last' ? 'last' : typeof n === 'number' && n >= 1 && n <= 31 ? n : null;

  // FORK (2026-12-31): in which order days of the month (d) and months (m) were read that no "of" ties together. See below.
  let order = '';
  let [daysRead, monthsRead] = [0, 0];
  const noteOrder = () => {
    if (monthDays.length > daysRead) order += 'd';
    if (monthsFilter.length > monthsRead) order += 'm';
    [daysRead, monthsRead] = [monthDays.length, monthsFilter.length];
  };

  let i = 0;
  while (i < toks.length) {
    noteOrder();
    const tok = toks[i];
    const next = toks[i + 1];
    const prev = toks[i - 1];
    if (monthNamed && (tok.t === 'ord' || tok.t === 'wd' || tok.t === 'class')) {
      monthNamed = weekdayClass = namedWeekday = false;
      wdOrdinals.length = weekdays.length = classToks.length = 0;
    }
    switch (tok.t) {
      case 'every':
        every = true;
        i++;
        break;
      case 'once':
        once = true;
        i++;
        break;
      case 'the':
        // "the 15", "on the 15": a day of the month, unlike a bare "15" (15 days).
        if (next?.t === 'num' && toks[i + 2]?.t !== 'unit' && toks[i + 2]?.t !== 'dayword' && toks[i + 2]?.t !== 'month') {
          const day = asMonthDay(next.n);
          if (day === null || !Number.isInteger(next.n)) return null;
          monthDays.push(day);
          i += 2;
        } else i++;
        break;
      case 'of': {
        // "… of the month", "… of each month": says the ordinal counts within the month.
        let j = i + 1;
        while (toks[j]?.t === 'the' || toks[j]?.t === 'every') j++;
        const target = toks[j];
        if (target?.t === 'unit' && target.unit === 'month' && target.mult === 1 && toks[j - 1]?.t !== 'num') {
          sawMonthWord = true;
          i = j + 1;
        } else if (target?.t === 'month') {
          i++; // "3rd of march": the month token is read on its own turn
        } else if (
          (target?.t === 'num' || target?.t === 'other') &&
          toks[j + 1]?.t === 'unit' &&
          (toks[j + 1] as { unit: Unit }).unit === 'month'
        ) {
          // "… of every 2 months", "… of every other month"
          const unit = toks[j + 1] as { t: 'unit'; unit: Unit; mult: number };
          setEvery((target.t === 'num' ? target.n : 2) * unit.mult, unit.unit);
          i = j + 2;
        } else return null;
        break;
      }
      case 'other':
        // "every other week", "every other friday"
        if (next?.t === 'unit') {
          setEvery(2 * next.mult, next.unit);
          i += 2;
        } else if (next?.t === 'dayword') {
          setEvery(2, 'day');
          i += 2;
        } else if (next?.t === 'class') {
          // FORK (2026-11-21): "every other weekday" = every 2nd weekday, "every other weekend"
          // = every 2nd weekend (it was every other WEEK on those days).
          classCount = 2;
          i++;
        } else if (next?.t === 'wd') {
          if (weekdays.length > 0 && !everyOther) return null; // (2026-12-28) "monday and every other friday"
          everyOther = true;
          i++;
        } else return null;
        break;
      case 'num':
        if (next?.t === 'unit') {
          setEvery(tok.n * next.mult, next.unit);
          i += 2;
        } else if (next?.t === 'dayword') {
          setEvery(tok.n, 'day');
          i += 2;
        } else if (next?.t === 'month') {
          // "3 march"
          const day = asMonthDay(tok.n);
          if (day === null || !Number.isInteger(tok.n)) return null;
          yearDates.push({ month: next.m, day });
          i += 2;
        } else if (next?.t === 'class') {
          // FORK (2026-11-21): "every 4 weekdays", "every 2 weekends" — the class is read on its turn.
          if (!Number.isInteger(tok.n) || tok.n < 1) return null;
          classCount = tok.n;
          i++;
        } else return null; // a number on its own is not calendar language
        break;
      case 'unit':
        // A unit with no number: "every week", "a month", "once a year".
        setEvery(tok.mult, tok.unit);
        if (tok.unit === 'month' && tok.mult === 1) sawMonthWord = true;
        i++;
        break;
      case 'adv':
        setEvery(tok.n, tok.unit);
        if (tok.unit === 'month') sawMonthWord = true;
        i++;
        break;
      case 'dayword':
        if (next?.t === 'num' && Number.isInteger(next.n) && asMonthDay(next.n) !== null) {
          monthDays.push(next.n); // "day 15"
          i += 2;
        } else if (prev?.t === 'every' || prev?.t === 'once') {
          setEvery(1, 'day'); // "each day"; "once a day" (FORK 2026-11-21: it was not understood)
          i++;
        } else return null;
        break;
      case 'lastday':
        monthDays.push('last');
        i++;
        break;
      case 'ord': {
        // A run of ordinals: "first and third monday", "1st and 15th".
        const run: (DayOrdinal | number)[] = [tok.n];
        let j = i + 1;
        while (toks[j]?.t === 'ord') {
          run.push((toks[j] as { t: 'ord'; n: DayOrdinal | number }).n);
          j++;
        }
        const after = toks[j];
        if (after?.t === 'dayword') {
          // "last day", "first day": of the month. "every 2nd day": an interval.
          const n = run[0];
          const ofFollows = toks[j + 1]?.t === 'of'; // "every 15th day of the month"
          const ofMonth = ofFollows ? toks[j + 2] : undefined;
          if (ofMonth?.t === 'month') {
            // (2026-12-30) "first day of march and last day of october", "every 1 Mar, last day of Mar" (as it is shown):
            // each with its own month, like "3rd of march" below
            for (const day of run.map(asMonthDay)) {
              if (day === null) return null;
              yearDates.push({ month: ofMonth.m, day });
            }
            i = j + 3;
            break;
          }
          if (run.length > 1) {
            // (2026-12-28) "1st and last day of the month", "15th, last day of the month" (as such a rule is shown)
            if (every && !ofFollows) return null;
            const days = run.map(asMonthDay);
            if (days.some((day) => day === null)) return null;
            monthDays.push(...(days as (number | 'last')[]));
          } else if (n === 'last' || n === 1 || !every || ofFollows) {
            const day = asMonthDay(n);
            if (day === null) return null;
            monthDays.push(day);
          } else if (typeof n === 'number') setEvery(n, 'day');
          else return null;
          i = j + 1;
        } else if (after?.t === 'unit') {
          // "every second week", "every 3rd month"
          if (run.length !== 1 || typeof run[0] !== 'number') return null;
          if (toks[j + 1]?.t === 'of') return null; // (2026-12-28) "first week of the month"
          setEvery(run[0] * after.mult, after.unit);
          i = j + 1;
        } else if (after?.t === 'wd' || after?.t === 'class') {
          // (2026-12-28) A day named before this has a word of its own, or none: "first monday and last friday", "monday
          // and every second friday". Both words were then taken for both days. Only the same word again, or another
          // word for the same day, makes a list.
          const sameWord = run.length === wdOrdinals.length && run.every((n) => wdOrdinals.includes(n as DayOrdinal));
          const sameDay =
            wdOrdinals.length > 0 &&
            (after.t === 'wd'
              ? weekdays.length === 1 && weekdays[0] === after.d
              : !namedWeekday && classToks.every((c) => c.which === after.which));
          if (weekdays.length > 0 && !sameWord && !sameDay) return null;
          for (const n of run) {
            if (typeof n === 'number' && (n < 1 || n > 5)) return null; // "15th monday"
            if (!wdOrdinals.includes(n as DayOrdinal)) wdOrdinals.push(n as DayOrdinal);
          }
          i = j;
        } else if (after?.t === 'month') {
          // "3rd march"
          for (const n of run) {
            const day = asMonthDay(n);
            if (day === null) return null;
            yearDates.push({ month: after.m, day });
          }
          i = j + 1;
        } else if (after?.t === 'of' && toks[j + 1]?.t === 'month') {
          // "3rd of march"
          for (const n of run) {
            const day = asMonthDay(n);
            if (day === null) return null;
            yearDates.push({ month: (toks[j + 1] as { t: 'month'; m: number }).m, day });
          }
          i = j + 2;
        } else {
          for (const n of run) {
            const day = asMonthDay(n);
            if (day === null) return null;
            monthDays.push(day);
          }
          i = j;
        }
        break;
      }
      case 'wd':
        namedWeekday = true;
        if (next?.t === 'range' && toks[i + 2]?.t === 'wd') {
          // "mon to fri", wrapping round the week if need be ("fri to mon")
          const end = (toks[i + 2] as { t: 'wd'; d: number }).d;
          for (let d = tok.d, steps = 0; steps < 7; d = (d + 1) % 7, steps++) {
            addWeekday(d);
            if (d === end) break;
          }
          i += 3;
        } else {
          addWeekday(tok.d);
          i++;
        }
        break;
      case 'class':
        weekdayClass = true;
        classToks.push({ days: tok.days, which: tok.which, ...(tok.oneDay ? { oneDay: true } : {}) });
        tok.days.forEach(addWeekday);
        i++;
        break;
      case 'month': {
        // "march 3", "march 3rd"; or a month on its own ("first monday of january", "every june").
        const after = toks[i + 1];
        let k = i + 2;
        while (after?.t === 'ord' && toks[k]?.t === 'ord') k++; // (2026-12-30) "… of jan, 1st and 3rd mon of jul": the whole run
        // (2026-12-31) "march 3rd, 5th of october": the last of the run has a month of its own
        const afterAfter = toks[k]?.t === 'of' && k > i + 2 ? toks[i + 2] : toks[k];
        // (A day written BEFORE its month — "3 march" — is paired by the number's own case and
        // never reaches this one, so a number after a month here belongs to this month.)
        const takesDay =
          (after?.t === 'num' && afterAfter?.t !== 'unit' && afterAfter?.t !== 'dayword') ||
          (after?.t === 'ord' && afterAfter?.t !== 'wd' && afterAfter?.t !== 'class' && afterAfter?.t !== 'unit' && afterAfter?.t !== 'dayword' && afterAfter?.t !== 'of');
        if (takesDay) {
          const n = (after as { n: DayOrdinal | number }).n;
          const day = asMonthDay(n);
          if (day === null || (typeof n === 'number' && !Number.isInteger(n))) return null;
          yearDates.push({ month: tok.m, day });
          i += 2;
        } else if (yearDates.length > 0) {
          // (2026-12-28) "15th of january, april and july", "1st and 15th of january and july": the days last named hold
          // for it too (it was the 1st)
          const lastNamed = yearDates[yearDates.length - 1].month;
          for (const { day } of yearDates.filter((d) => d.month === lastNamed)) {
            if (!yearDates.some((d) => d.month === tok.m && d.day === day)) yearDates.push({ month: tok.m, day });
          }
          i++;
        } else if (wdOrdinals.length > 0 && weekdays.length > 0) {
          // "first monday of january", and "… and july" after it
          nthOfMonth.push({ month: tok.m, days: { ordinals: [...wdOrdinals], weekdays: [...weekdays], classToks: [...classToks], weekdayClass, namedWeekday } });
          monthNamed = true;
          i++;
        } else {
          if (!monthsFilter.includes(tok.m)) monthsFilter.push(tok.m);
          i++;
        }
        break;
      }
      default:
        return null; // a stray "to", …
    }
  }

  noteOrder();

  const invalid: RotationRule = { kind: 'invalid', text };
  // FORK (2026-12-31): "first day in march and last day in october", "the 1 of january and the 15 of july". Each day has its own
  // month, and both were taken for both months: four days a year. Only "of" right between the two ties them together.
  if (/d+m+d|m+d+m/.test(order) && monthsFilter.length > 1 && uniqueDays(monthDays).length > 1) return invalid;
  if (conflict) {
    // Two different lengths. With calendar words around them the text contradicts itself;
    // on their own they are a compound duration ("2 weeks 3 days") for the duration reader.
    const calendarWords =
      weekdays.length > 0 || wdOrdinals.length > 0 || monthDays.length > 0 || yearDates.length > 0 || monthsFilter.length > 0;
    return calendarWords ? invalid : null;
  }
  // Narrowing loses track of `interval` across the closures above; read it once.
  const iv = interval as { n: number; unit: Unit } | null;
  const wholeInterval = (unit: Unit): number | null =>
    iv && iv.unit === unit && Number.isInteger(iv.n) && iv.n >= 1 && iv.n <= (unit === 'week' ? MAX_SKIP_WEEKS : MAX_SKIP_MONTHS)
      ? iv.n
      : null;

  /** The days that "first and third monday", "last weekend" name in a month. Null: not understood. */
  const nthDays = (named: NthDays): MonthDaySpec[] | null => {
    // "First weekend of the month" is its two days, "first weekend day" one of them. (Until 2026-12-28 both were read
    // as the first weekend DAY, and "second weekend" as the first one's Sunday; until 2026-12-30 it was refused.)
    const weekends = named.classToks.some((c) => c.which === 'weekend' && !c.oneDay);
    if (weekends && (named.namedWeekday || named.classToks.some((c) => c.which !== 'weekend' || c.oneDay))) return null; // "first weekend and monday"
    // A class and a named day together ("weekdays and saturday") is just a list of days.
    const asClass = named.weekdayClass && !named.namedWeekday;
    // (2026-12-31) "first weekday and first weekend day": two days. As one group of all seven it was the 1st of the month.
    if (asClass && named.classToks.some((c) => c.which !== named.classToks[0].which)) return null;
    return named.ordinals.map((ordinal) =>
      weekends
        ? { on: 'weekend', ordinal, days: named.classToks[0].days, ...(once ? { once: true as const } : {}) }
        : { on: 'weekday', ordinal, weekdays: sortWeekdays(named.weekdays), asClass }
    );
  };
  if (nthOfMonth.length > 0) {
    // … with nothing left over, and nothing else beside them
    if (!monthNamed || monthDays.length > 0 || yearDates.length > 0 || monthsFilter.length > 0 || everyOther || classCount !== null) return invalid;
    if (iv && !(iv.unit === 'month' && (iv.n === 1 || iv.n === 12))) return invalid;
    const dates: { month: number; spec: MonthDaySpec }[] = [];
    for (const { month, days } of nthOfMonth) {
      const specs = nthDays(days);
      if (!specs) return invalid;
      for (const spec of specs) if (!dates.some((d) => JSON.stringify(d) === JSON.stringify({ month, spec }))) dates.push({ month, spec });
    }
    return { kind: 'yearly', dates };
  }
  // (2026-12-30) "friday of the month", "once on a weekend of the month": which one? They were every Friday and once a weekend.
  // (2026-12-31) "every monday of the month" says which.
  if (sawMonthWord && !iv && !every && weekdays.length > 0 && wdOrdinals.length === 0) return invalid;

  // --- FORK (2026-11-21): a class of days counted, or once per period ------------------
  const onlyClass =
    classToks.length === 1 && !namedWeekday && wdOrdinals.length === 0 && monthDays.length === 0 && yearDates.length === 0 && monthsFilter.length === 0
      ? classToks[0]
      : null;
  /** One day per weekend, every N weeks: the weekend's first day (the class lists it first). */
  const weekendRule = (everyWeeks: number, days: number[]): RotationRule =>
    everyWeeks > MAX_SKIP_WEEKS ? invalid : { kind: 'weekly', everyWeeks, weekdays: [days[0]], weekend: true };
  if (classCount !== null) {
    // "every 4 weekdays", "every other weekday"; "every 2 weekends" (both days of every second
    // weekend), "once every 2 weekends" (one day of it)
    if (!onlyClass || iv) return invalid;
    if (onlyClass.which === 'weekend') {
      if (once) return weekendRule(classCount, onlyClass.days);
      if (classCount > MAX_SKIP_WEEKS) return invalid;
      return { kind: 'weekly', everyWeeks: classCount, weekdays: sortWeekdays(onlyClass.days) };
    }
    if (once || classCount > MAX_SKIP_WEEKS * 5) return invalid;
    return { kind: 'workdays', n: classCount, weekdays: sortWeekdays(onlyClass.days) };
  }
  if (onlyClass && onlyClass.which === 'weekend' && once && (iv === null || iv.unit === 'week')) {
    // "once a week on weekends", "once on a weekend", "once a fortnight on weekends": one day
    // per weekend, its first. Without "once" a weekend is both days (owner, 2026-11-21).
    let everyWeeks = 1;
    if (iv) {
      const n = wholeInterval('week');
      if (n === null) return invalid;
      everyWeeks = n;
    }
    return weekendRule(everyWeeks, onlyClass.days);
  }
  // "once a week on weekdays", "once a fortnight on tue or thu", "once a month on weekends",
  // "once a month on monday": the length, then the first of those days. Days of the week only;
  // one day with a length in weeks is the weekly rule below ("once a fortnight on monday" =
  // every 2 weeks on Monday). Several days with no length — "Weekdays once" — are not
  // understood (the check in parseCalendar).
  const daysOfTheWeekOnly =
    weekdays.length > 0 && wdOrdinals.length === 0 && monthDays.length === 0 && yearDates.length === 0 && monthsFilter.length === 0 && !everyOther;
  if (once && iv && daysOfTheWeekOnly && (weekdays.length > 1 || iv.unit !== 'week')) {
    if (iv.unit === 'month') {
      const n = wholeInterval('month');
      if (n === null) return invalid;
      return { kind: 'intervalOn', days: 0, months: n, weekdays: sortWeekdays(weekdays) };
    }
    const days = iv.unit === 'week' ? iv.n * 7 : iv.n;
    if (!Number.isInteger(days) || days < 1 || days > MAX_INTERVAL_DAYS) return invalid;
    return { kind: 'intervalOn', days, months: 0, weekdays: sortWeekdays(weekdays) };
  }

  // --- weekdays -------------------------------------------------------------
  if (weekdays.length > 0) {
    if (monthDays.length > 0 || yearDates.length > 0) return invalid;
    // A class and a named day together ("weekdays and saturday") is just a list of days.
    const asClass = weekdayClass && !namedWeekday;
    if (wdOrdinals.length > 0) {
      const only = wdOrdinals.length === 1 ? wdOrdinals[0] : null;
      // "every second tuesday": every other Tuesday. Only with "every", only for 2nd–5th, and
      // only when nothing says "of the month".
      if (every && !sawMonthWord && monthsFilter.length === 0 && !iv && typeof only === 'number' && only >= 2) {
        // (2026-12-28) "every second weekday" as "every other weekday": it was every other WEEK, on all five
        if (asClass && classToks.length === 1 && classToks[0].which === 'weekdays') {
          return { kind: 'workdays', n: only, weekdays: sortWeekdays(weekdays) };
        }
        return { kind: 'weekly', everyWeeks: only, weekdays: sortWeekdays(weekdays) };
      }
      const specs = nthDays({ ordinals: wdOrdinals, weekdays, classToks, weekdayClass, namedWeekday });
      if (!specs) return invalid;
      if (monthsFilter.length > 0) { // "january: first monday"
        if (iv && !(iv.unit === 'month' && (iv.n === 1 || iv.n === 12))) return invalid;
        return {
          kind: 'yearly',
          dates: monthsFilter.flatMap((month) => specs.map((spec) => ({ month, spec }))),
        };
      }
      let everyMonths = 1;
      if (iv) {
        const n = wholeInterval('month');
        if (n === null) return invalid;
        everyMonths = n;
      }
      return { kind: 'monthly', everyMonths, days: specs };
    }
    if (monthsFilter.length > 0) return invalid;
    let everyWeeks = everyOther ? 2 : 1;
    if (iv) {
      const n = wholeInterval('week');
      if (n === null || everyOther) return invalid;
      everyWeeks = n;
    }
    return { kind: 'weekly', everyWeeks, weekdays: sortWeekdays(weekdays) };
  }
  if (wdOrdinals.length > 0 || everyOther) return invalid;

  // --- days of the month ------------------------------------------------------
  if (monthDays.length > 0) {
    if (yearDates.length > 0) return invalid;
    const specs: MonthDaySpec[] = uniqueDays(monthDays).map((day) => ({ on: 'date', day }));
    if (monthsFilter.length > 0) {
      if (iv && !(iv.unit === 'month' && (iv.n === 1 || iv.n === 12))) return invalid;
      return {
        kind: 'yearly',
        dates: monthsFilter.flatMap((month) => specs.map((spec) => ({ month, spec }))),
      };
    }
    let everyMonths = 1;
    if (iv) {
      const n = wholeInterval('month');
      if (n === null) return invalid;
      everyMonths = n;
    }
    return { kind: 'monthly', everyMonths, days: specs };
  }

  // --- dates of the year ------------------------------------------------------
  if (yearDates.length > 0 || monthsFilter.length > 0) {
    if (iv && !(iv.unit === 'month' && iv.n === 12)) return invalid;
    if (yearDates.length > 0 && monthsFilter.length > 0) return invalid; // (2026-12-28) "march and 3 june": which day of March?
    const dates: { month: number; spec: MonthDaySpec }[] = [
      ...yearDates.map(({ month, day }) => ({ month, spec: { on: 'date', day } as MonthDaySpec })),
      // A month with no day: its first day.
      ...monthsFilter.map((month) => ({ month, spec: { on: 'date', day: 1 } as MonthDaySpec })),
    ];
    return { kind: 'yearly', dates };
  }

  // --- an interval and nothing else ---------------------------------------------
  if (iv) {
    if (!Number.isInteger(iv.n)) return null; // "1.5 weeks": the duration reader takes it
    if (iv.unit === 'month') {
      if (iv.n === 0) return intervalRule(0, 'always due', text); // as "0", "0 days", "0 weeks"
      if (iv.n < 1 || iv.n > MAX_INTERVAL_DAYS / 30) return invalid;
      return { kind: 'months', months: iv.n };
    }
    const days = iv.unit === 'week' ? iv.n * 7 : iv.n;
    const label = days === 0 ? 'always due' : iv.unit === 'week' ? plural(iv.n, 'week') : plural(iv.n, 'day');
    return intervalRule(days, label, text);
  }
  return null;
}

/** Monday first — the order they are shown in, and the fork's weeks start on Monday. */
function sortWeekdays(days: number[]): number[] {
  return [...new Set(days)].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
}

function uniqueDays(days: (number | 'last')[]): (number | 'last')[] {
  const numbers = [...new Set(days.filter((d): d is number => d !== 'last'))].sort((a, b) => a - b);
  return days.includes('last') ? [...numbers, 'last'] : numbers;
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

type Ymd = { y: number; m: number; d: number };

const toYmd = (ms: number): Ymd => {
  const date = new Date(ms);
  return { y: date.getFullYear(), m: date.getMonth(), d: date.getDate() };
};
/** A whole-day number for a calendar date, free of time zones and daylight saving. */
const dayNumber = (x: Ymd): number => Math.round(Date.UTC(x.y, x.m, x.d) / MS_PER_DAY);
const fromDayNumber = (n: number): Ymd => {
  const date = new Date(n * MS_PER_DAY);
  return { y: date.getUTCFullYear(), m: date.getUTCMonth(), d: date.getUTCDate() };
};
/** 0 = Sunday. 1 January 1970 was a Thursday. */
const weekdayOf = (n: number): number => (((n + 4) % 7) + 7) % 7;
/** Which Monday-to-Sunday week a day is in. */
const weekIndex = (n: number): number => Math.floor((n + 3) / 7);
const monthIndex = (x: Ymd): number => x.y * 12 + x.m;
const daysInMonth = (y: number, m: number): number => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

/** The weekends of `x`'s month, each as the days of the month in it: one that is cut by the month's start or end has one. */
function weekendsOfMonth(x: Ymd, [first, second]: number[]): number[][] {
  const weekends: number[][] = [];
  const last = daysInMonth(x.y, x.m);
  for (let d = 1, n = dayNumber({ ...x, d: 1 }); d <= last; d++, n++) {
    if (weekdayOf(n) === first || (weekdayOf(n) === second && d === 1)) weekends.push([d]);
    else if (weekdayOf(n) === second) weekends[weekends.length - 1].push(d);
  }
  return weekends;
}

function matchesMonthDay(spec: MonthDaySpec, x: Ymd): boolean {
  const last = daysInMonth(x.y, x.m);
  if (spec.on === 'date') {
    if (spec.day === 'last') return x.d === last;
    return x.d === spec.day || (spec.day > last && x.d === last);
  }
  const n = dayNumber(x);
  if (spec.on === 'weekend') {
    if (!spec.days.includes(weekdayOf(n))) return false;
    const weekends = weekendsOfMonth(x, spec.days);
    const at = spec.ordinal === 'last' ? weekends.length - 1 : spec.ordinal === 'penultimate' ? weekends.length - 2 : spec.ordinal - 1;
    const days = weekends[at] ?? []; // not every month has a fifth
    return spec.once ? days[0] === x.d : days.includes(x.d);
  }
  if (!spec.weekdays.includes(weekdayOf(n))) return false;
  if (!spec.asClass) {
    // The nth Monday: its day of the month says which one it is.
    if (spec.ordinal === 'last') return x.d + 7 > last;
    if (spec.ordinal === 'penultimate') return x.d + 7 <= last && x.d + 14 > last;
    return Math.ceil(x.d / 7) === spec.ordinal;
  }
  // The nth day of the group: count the group's days in this month.
  const inGroup = (d: number) => spec.weekdays.includes(weekdayOf(n - x.d + d));
  if (spec.ordinal === 'last' || spec.ordinal === 'penultimate') {
    // The last has none of the group after it in the month; the one before it has one.
    let after = 0;
    for (let d = x.d + 1; d <= last; d++) if (inGroup(d)) after++;
    return after === (spec.ordinal === 'last' ? 0 : 1);
  }
  let count = 0;
  for (let d = 1; d <= x.d; d++) if (inGroup(d)) count++;
  return count === spec.ordinal;
}

/** Is this a day the rule names — leaving aside which weeks or months it skips? */
function matchesDay(rule: RotationRule, x: Ymd): boolean {
  switch (rule.kind) {
    case 'weekly':
      return rule.weekdays.includes(weekdayOf(dayNumber(x)));
    case 'monthly':
      return rule.days.some((spec) => matchesMonthDay(spec, x));
    case 'yearly':
      return rule.dates.some(({ month, spec }) => month === x.m && matchesMonthDay(spec, x));
    default:
      return false;
  }
}

export interface NextRotation {
  /** ms: the day the item returns, at the time of day of `now`. */
  date: number;
  /** Whole days from the day of `now` (fractional only for a fractional interval). */
  days: number;
}

/** Entries that neither review an item nor move its date. */
const DATELESS_ENTRIES = new Set(['priorityChange', 'importedRep', 'movedRep']);

/**
 * FORK (2026-12-31): a due date in the history is midnight where it was written. Seven hours further west that is the evening of
 * the day before: "every 2 weeks on monday", moved once in Sydney and reviewed in Muscat, changed over to the other weeks. Its
 * noon is the same day anywhere within twelve hours of there. A time of day stays as it is (where RemNote gives no day the due
 * date is one): no midnight, wherever it was, falls between two quarters of an hour.
 */
const sameDayHere = (at: number): number => (at % (15 * 60_000) === 0 ? at + 12 * 3_600_000 : at);

/**
 * FORK (2026-12-30): the date from which a rule that skips weeks or months counts: the due date the item had before the days
 * that were picked once. "Every 2 weeks on monday", pulled forward to a Wednesday in the table and reviewed there, came back
 * on the Monday of the week in between, and stayed in those weeks. An entry with `keepsInterval` holds, as `scheduled`, the
 * date it moved the item away from; a Skip to another day, which writes no entry, leaves it as `skippedFrom` on the last one.
 */
export function rhythmDate(
  due: number,
  history: { scheduled?: number; interval?: number; keepsInterval?: boolean; skippedFrom?: number; eventType?: string }[] = []
): number {
  let from = due;
  for (const entry of [...history].reverse()) {
    if (typeof entry?.skippedFrom === 'number') from = sameDayHere(entry.skippedFrom);
    if (DATELESS_ENTRIES.has(entry?.eventType ?? '')) continue;
    // (2026-12-31) A session added with "Reschedule next repetition" unticked: it moved nothing, and has no interval.
    if (entry?.eventType === 'externalRep' && entry.interval === undefined) continue;
    if (!entry?.keepsInterval || typeof entry.scheduled !== 'number') break;
    from = sameDayHere(entry.scheduled);
  }
  return from;
}

/**
 * When an item reviewed at `now` comes back under `rule`.
 *
 * `due` is the item's current due date (as rhythmDate gives it); a rule that skips weeks or months counts them from
 * it (see the header). Null for `none` and `invalid` — the scheduler decides then.
 */
export function nextRotationDate(rule: RotationRule, now: number, due?: number | null): NextRotation | null {
  switch (rule.kind) {
    case 'none':
    case 'invalid':
      return null;
    case 'interval': {
      // As Rotation always worked: N days after the review. A whole number of days is counted
      // on the calendar, at the same time of day — `now + N × 24 h` lands a day off across a
      // daylight-saving change (review, 2026-11-15; in Sydney, Rotation 1 reviewed at 00:30
      // on the 25-hour day came back due the same day).
      if (Number.isInteger(rule.days)) {
        const landing = new Date(now);
        landing.setDate(landing.getDate() + rule.days);
        return { date: landing.getTime(), days: rule.days };
      }
      // A fractional length ("1.5 weeks") stays a plain span. Rounded for the history entry.
      return { date: now + rule.days * MS_PER_DAY, days: Math.round(rule.days * 10) / 10 };
    }
    case 'months':
      return atTimeOfDay(addMonths(toYmd(now), rule.months), now);
    case 'workdays': {
      // FORK (2026-11-21): count the listed days after the day of the review.
      let n = dayNumber(toYmd(now));
      let left = rule.n;
      for (let steps = 0; left > 0 && steps < MAX_SCAN_DAYS; steps++) {
        n++;
        if (rule.weekdays.includes(weekdayOf(n))) left--;
      }
      return left > 0 ? null : atTimeOfDay(fromDayNumber(n), now);
    }
    case 'intervalOn': {
      // FORK (2026-11-21): the interval first, then on to the first of the listed days.
      const today = toYmd(now);
      let n = dayNumber(rule.months > 0 ? addMonths(today, rule.months) : today) + (rule.months > 0 ? 0 : rule.days);
      for (let steps = 0; !rule.weekdays.includes(weekdayOf(n)) && steps < 7; steps++) n++;
      return atTimeOfDay(fromDayNumber(n), now);
    }
    default: {
      const todayN = dayNumber(toYmd(now));
      const every = rule.kind === 'weekly' ? rule.everyWeeks : rule.kind === 'monthly' ? rule.everyMonths : 1;
      const unitIndex = (x: Ymd) => (rule.kind === 'weekly' ? weekIndex(dayNumber(x)) : monthIndex(x));
      // The rhythm to keep: the due date's week or month — if the due date is a day of the rule.
      let anchor: number | null = null;
      if (every > 1 && due != null && Number.isFinite(due)) {
        const dueYmd = toYmd(due);
        if (matchesDay(rule, dueYmd)) anchor = unitIndex(dueYmd);
      }
      const scan = (rhythm: number | null): NextRotation | null => {
        for (let n = todayN + 1; n <= todayN + MAX_SCAN_DAYS; n++) {
          const x = fromDayNumber(n);
          if (!matchesDay(rule, x)) continue;
          if (rhythm !== null && (((unitIndex(x) - rhythm) % every) + every) % every !== 0) continue;
          return atTimeOfDay(x, now);
        }
        return null;
      };
      // A rhythm whose months never hold the day ("every 2 years on the fifth monday of
      // february", from an odd year) must not leave the item without a date: the series
      // then starts at the next matching day, as it does when there is no rhythm to keep.
      return (anchor !== null ? scan(anchor) : null) ?? scan(null);
    }
  }
}

/** FORK (2026-12-30): what Next gives this item at `now` by its Rotation. Null: the scheduler decides. */
export function nextByRotation(
  item: { rotation?: string | null; nextRepDate: number; history?: Parameters<typeof rhythmDate>[1] | null },
  weekend: RotationOptions['weekend'],
  now = Date.now()
): NextRotation | null {
  return nextRotationDate(parseRotation(item.rotation, { weekend }), now, rhythmDate(item.nextRepDate, item.history ?? []));
}

/** N calendar months after `day`; a day the month lacks (the 31st in April) is its last. */
function addMonths(day: Ymd, months: number): Ymd {
  const target = day.y * 12 + day.m + months;
  const y = Math.floor(target / 12);
  const m = target % 12;
  return { y, m, d: Math.min(day.d, daysInMonth(y, m)) };
}

/** `day`, at the wall-clock time of `now`, with the whole days between them. */
function atTimeOfDay(day: Ymd, now: number): NextRotation {
  const clock = new Date(now);
  const date = new Date(day.y, day.m, day.d, clock.getHours(), clock.getMinutes(), clock.getSeconds()).getTime();
  return { date, days: dayNumber(day) - dayNumber(toYmd(now)) };
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function ordinalText(n: number | 'last' | 'penultimate'): string {
  if (n === 'last') return 'last';
  if (n === 'penultimate') return '2nd-last';
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th';
  return `${n}${suffix}`;
}

const setKey = (days: number[]): string => [...days].sort((a, b) => a - b).join('');

/** "Mon", "Mon or Fri", "Mon, Wed or Fri": one of these days. */
const orList = (names: string[]): string =>
  names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`;

function weekdaySetText(days: number[], classes: WeekClasses): string {
  const key = setKey(days);
  if (key === setKey(classes.weekdays)) return 'weekdays';
  if (key === setKey(classes.weekend)) return 'weekends';
  return days.map((d) => WEEKDAY_NAMES[d]).join(', ');
}

function monthDayText(spec: MonthDaySpec, classes: WeekClasses): string {
  if (spec.on === 'date') return spec.day === 'last' ? 'last day' : ordinalText(spec.day);
  if (spec.on === 'weekend') return `${ordinalText(spec.ordinal)} weekend`;
  const key = setKey(spec.weekdays);
  // (2026-12-30) Days that were named are shown by name: "first sat and sun" is no weekend (in a month that starts on a
  // Sunday they are six days apart) and "1st weekends of the month", as it was shown, would be another rule.
  const names = spec.weekdays.map((d) => WEEKDAY_NAMES[d]).join(', ');
  const group = !spec.asClass
    ? names
    : key === setKey(classes.weekdays)
    ? 'weekday'
    : key === setKey(classes.weekend)
    ? 'weekend day'
    : names;
  return `${ordinalText(spec.ordinal)} ${group}`;
}

/**
 * The days of one month. (2026-12-30) Several of several days, "first and third mon and fri", as they are written: "1st Mon,
 * Fri, 3rd Mon, Fri" reads as something else.
 */
function monthDaysText(specs: MonthDaySpec[], classes: WeekClasses, of = ''): string {
  const named = (spec: MonthDaySpec) => (spec.on === 'weekday' && !spec.asClass && spec.weekdays.length > 1 ? setKey(spec.weekdays) : null);
  const [first] = specs;
  if (specs.length > 1 && first.on === 'weekday' && named(first) && specs.every((spec) => named(spec) === named(first))) {
    const ordinals = specs.map((spec) => ordinalText((spec as typeof first).ordinal));
    return `${ordinals.join(', ')} ${first.weekdays.map((d) => WEEKDAY_NAMES[d]).join(', ')}${of}`;
  }
  return specs.map((spec) => monthDayText(spec, classes) + of).join(', ');
}

/**
 * The rule in a few words, as the plugin understood it: "every Sun", "weekdays",
 * "every 2 weeks on Mon", "1st of the month", "1st Sat of the month", "every 5 days".
 * Empty for `none` and `invalid`. `options.weekend` as for parseRotation: a set of days is
 * called "weekdays" or "weekends" only when it is that setting's.
 */
export function describeRotation(rule: RotationRule, options?: RotationOptions): string {
  const classes = weekClasses(options);
  switch (rule.kind) {
    case 'none':
    case 'invalid':
      return '';
    case 'interval':
      return rule.label;
    case 'months':
      return rule.months % 12 === 0 ? plural(rule.months / 12, 'year') : plural(rule.months, 'month');
    case 'weekly': {
      if (rule.weekend) {
        return rule.everyWeeks === 1
          ? 'once a weekend'
          : rule.everyWeeks === 2
          ? 'once every other weekend'
          : `once every ${rule.everyWeeks} weekends`;
      }
      const set = weekdaySetText(rule.weekdays, classes);
      if (rule.weekdays.length === 7 && rule.everyWeeks === 1) return 'every day';
      if (rule.everyWeeks > 1) return `every ${rule.everyWeeks} weeks on ${set}`;
      return set === 'weekdays' || set === 'weekends' ? set : `every ${set}`;
    }
    case 'workdays': {
      const set = weekdaySetText(rule.weekdays, classes);
      const unit = set === 'weekdays' ? 'weekday' : set === 'weekends' ? 'weekend day' : `day of ${set}`;
      return rule.n === 1 ? `every ${unit}` : `every ${rule.n} ${unit}s`;
    }
    case 'intervalOn': {
      const span =
        rule.months > 0
          // (2026-12-28) "once" with every length: typed back in without it, the words were another rule.
          ? rule.months === 1 ? 'once a month' : `once every ${rule.months} months`
          : rule.days === 1 ? 'once a day' : rule.days === 7 ? 'once a week' : rule.days === 14 ? 'once a fortnight' : rule.days % 7 === 0 ? `once every ${rule.days / 7} weeks` : `once every ${rule.days} days`;
      const set = weekdaySetText(rule.weekdays, classes);
      // (2026-12-30) "Once a week, on a weekend day" is once a weekend when it is read: by their names, with a length in weeks.
      const inWeeks = rule.months === 0 && rule.days % 7 === 0;
      const on =
        set === 'weekdays' ? 'a weekday' : set === 'weekends' && !inWeeks ? 'a weekend day' : orList(rule.weekdays.map((d) => WEEKDAY_NAMES[d]));
      return `${span}, on ${on}`;
    }
    case 'monthly': {
      // "once" stands for one weekend only (parseCalendar), so it goes in front of the whole
      const once = rule.days.some((d) => d.on === 'weekend' && d.once) ? 'once on the ' : '';
      const days = once + monthDaysText(rule.days, classes);
      if (rule.everyMonths === 1) return `${days} of the month`;
      return rule.everyMonths % 12 === 0
        ? `${days}, ${plural(rule.everyMonths / 12, 'year')}`
        : `${days}, every ${rule.everyMonths} months`;
    }
    case 'yearly':
      return (
        (rule.dates.some(({ spec }) => spec.on === 'weekend' && spec.once) ? 'once on the ' : 'every ') +
        rule.dates
          // those of one month together, for monthDaysText
          .reduce<{ month: number; specs: MonthDaySpec[] }[]>((groups, { month, spec }) => {
            const last = groups[groups.length - 1];
            if (last?.month === month) last.specs.push(spec);
            else groups.push({ month, specs: [spec] });
            return groups;
          }, [])
          .map(({ month, specs }) =>
            specs[0].on === 'date'
              ? specs.map((spec) => `${spec.on === 'date' && spec.day !== 'last' ? spec.day : 'last day of'} ${MONTH_NAMES[month]}`).join(', ')
              : monthDaysText(specs, classes, ` of ${MONTH_NAMES[month]}`)
          )
          .join(', ')
      );
  }
}

/** What to tell someone whose Rotation text was not understood. */
export const ROTATION_HELP =
  'Rotation was not understood. Examples: 5 days · 2 weeks · sunday · mon, wed, fri · weekdays · weekends · ' +
  'every 2 weekdays · once a week on weekdays · once on a weekend · ' +
  'every 2 weeks on monday · 1st · 1st and 15th · last day of the month · first saturday of the month · ' +
  'first weekend of the month · 3 march. ' +
  'Leave it empty (or "default") for the normal schedule.';

/** The same for Next's hover tip, which has two lines of 60 characters (answer_buttons.tsx). */
export const ROTATION_HELP_SHORT =
  'Rotation not understood. Examples: 5 days · 2 weeks · mon, fri · weekdays · 1st and 15th';

// ---------------------------------------------------------------------------
// For the Incremental Rems table (2026-11-24, owner request: sort and filter by Rotation)
// ---------------------------------------------------------------------------

const DAYS_PER_MONTH = 365.25 / 12;

/**
 * About how many days apart a rule brings an item back: "every 5 days" 5, "weekdays" 1.4,
 * "1st and 15th" ~15, "3 march" 365. What the table sorts by. Null for `none` and `invalid`.
 * For "once a week, on a weekday" it is the week: the days to the next listed day are left out.
 */
export function rotationPeriodDays(rule: RotationRule): number | null {
  switch (rule.kind) {
    case 'none':
    case 'invalid':
      return null;
    case 'interval':
      return rule.days;
    case 'months':
      return rule.months * DAYS_PER_MONTH;
    case 'weekly':
      return (7 * rule.everyWeeks) / Math.max(1, rule.weekdays.length);
    case 'workdays':
      return (7 * rule.n) / Math.max(1, rule.weekdays.length);
    case 'intervalOn':
      return rule.months > 0 ? rule.months * DAYS_PER_MONTH : rule.days;
    case 'monthly':
      return (rule.everyMonths * DAYS_PER_MONTH) / Math.max(1, daysPerPeriod(rule)); // (2026-12-28) "first mon and tue" is two days
    case 'yearly':
      return 365.25 / Math.max(1, daysPerPeriod(rule));
  }
}

/** The four kinds of rule the table's Rotation filter offers, besides none and not understood. */
export type RotationGroup = 'every' | 'week' | 'month' | 'year';

export const ROTATION_GROUP_LABELS: Record<RotationGroup, string> = {
  every: 'Every N days or months',
  week: 'Days of the week',
  month: 'Days of the month',
  year: 'Dates in the year',
};

/** Which of the four a rule is: a length, days of the week, days of the month, dates in the year. */
export function rotationGroup(rule: RotationRule): RotationGroup | null {
  switch (rule.kind) {
    case 'none':
    case 'invalid':
      return null;
    case 'interval':
    case 'months':
      return 'every';
    case 'weekly':
    case 'workdays':
    case 'intervalOn':
      return 'week';
    case 'monthly':
      return 'month';
    case 'yearly':
      return 'year';
  }
}
