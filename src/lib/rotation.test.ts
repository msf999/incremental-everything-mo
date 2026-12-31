/**
 * FORK-ONLY (2026-11-14). Tests for the Rotation reader. Run with `npm test`
 * (Node >= 20), or this file alone: `npx ts-node --transpile-only src/lib/rotation.test.ts`.
 *
 * Dates are local, as the plugin's are; nothing here depends on the time zone.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  describeRotation,
  nextByRotation,
  nextRotationDate,
  parseRotation,
  rotationGroup,
  rotationPeriodDays,
  RotationRule,
  ROTATION_HELP,
  ROTATION_HELP_SHORT,
} from './rotation';

/** Local time. Months are 1-based here, for readability. */
const at = (y: number, m: number, d: number, h = 21, min = 30) => new Date(y, m - 1, d, h, min, 0).getTime();
const ymd = (ms: number) => {
  const x = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
};
/** The landing day for `text`, reviewed at `now`, with the item due at `due`. */
const lands = (text: string, now: number, due?: number) => {
  const next = nextRotationDate(parseRotation(text), now, due);
  return next ? ymd(next.date) : null;
};
const says = (text: string) => describeRotation(parseRotation(text));
const kind = (text: string | undefined | null) => parseRotation(text).kind;

// 2026: 2 Nov is a Monday, 14 Nov a Saturday.
const SAT_14_NOV = at(2026, 11, 14);

describe('parseRotation — nothing, and intervals', () => {
  it('reads an empty or default value as no rotation', () => {
    for (const t of [undefined, null, '', '   ', 'Default', 'default', 'DEFAULT', 'none']) {
      assert.equal(kind(t), 'none', String(t));
    }
  });

  it('reads a bare number as days', () => {
    assert.deepEqual(parseRotation('5'), { kind: 'interval', days: 5, label: 'every 5 days' });
    assert.equal(says('1'), 'every day');
    assert.deepEqual(parseRotation('0'), { kind: 'interval', days: 0, label: 'always due' });
  });

  it('reads plain durations', () => {
    const days = (t: string) => (parseRotation(t) as Extract<RotationRule, { kind: 'interval' }>).days;
    assert.equal(days('5 days'), 5);
    assert.equal(days('5d'), 5);
    assert.equal(days('2 weeks'), 14);
    assert.equal(days('2w'), 14);
    assert.equal(days('every 3 days'), 3);
    assert.equal(days('1.5 weeks'), 10.5);
    assert.equal(days('1,5 weeks'), 10.5);
    assert.equal(days('2 weeks 3 days'), 17);
    assert.equal(days('1 week, 2 days'), 9);
    assert.equal(days('daily'), 1);
    assert.equal(days('every day'), 1);
    assert.equal(days('everyday'), 1);
    assert.equal(days('weekly'), 7);
    assert.equal(days('every week'), 7);
    assert.equal(days('once a week'), 7);
    assert.equal(days('fortnightly'), 14);
    assert.equal(days('biweekly'), 14);
    assert.equal(days('every other week'), 14);
    assert.equal(days('every other day'), 2);
    assert.equal(days('every 2nd day'), 2);
    assert.equal(says('2 weeks'), 'every 2 weeks');
    assert.equal(says('weekly'), 'every week');
    assert.equal(says('2 weeks 3 days'), 'every 2 weeks 3 days');
  });

  it('reads months and years as calendar months', () => {
    assert.deepEqual(parseRotation('6 months'), { kind: 'months', months: 6 });
    assert.deepEqual(parseRotation('monthly'), { kind: 'months', months: 1 });
    assert.deepEqual(parseRotation('every month'), { kind: 'months', months: 1 });
    assert.deepEqual(parseRotation('quarterly'), { kind: 'months', months: 3 });
    assert.deepEqual(parseRotation('1 year'), { kind: 'months', months: 12 });
    assert.deepEqual(parseRotation('1y'), { kind: 'months', months: 12 });
    assert.deepEqual(parseRotation('yearly'), { kind: 'months', months: 12 });
    assert.equal(says('6 months'), 'every 6 months');
    assert.equal(says('yearly'), 'every year');
    assert.equal(says('2 years'), 'every 2 years');
  });

  it('refuses what it cannot read, instead of guessing', () => {
    for (const t of [
      '30m', // finer than a day
      '2 hours',
      '0.5',
      '-3 days',
      'hello',
      '2 weeks on mnday', // a typo must not become "2 weeks"
      'every 2 weeks on the 1st', // weeks and a day of the month
      '15th monday',
      'monday 3 march',
      'tomorrow',
      '3 march 2027', // a one-off date is not a rotation
      '40000 days',
    ]) {
      assert.equal(kind(t), 'invalid', t);
      assert.equal(nextRotationDate(parseRotation(t), SAT_14_NOV), null, t);
    }
  });
});

describe('parseRotation — days of the week', () => {
  it('reads one weekday, however it is written', () => {
    for (const t of ['sunday', 'Sunday', 'sun', 'Sundays', 'every sunday', 'on sunday', 'next sunday', 'each Sun.']) {
      assert.deepEqual(parseRotation(t), { kind: 'weekly', everyWeeks: 1, weekdays: [0] }, t);
    }
    assert.equal(says('sunday'), 'every Sun');
  });

  it('reads several weekdays', () => {
    for (const t of ['mon, wed, fri', 'monday and wednesday and friday', 'mon/wed/fri', 'fri wed mon', 'Mon & Wed & Fri']) {
      assert.deepEqual(parseRotation(t), { kind: 'weekly', everyWeeks: 1, weekdays: [1, 3, 5] }, t);
    }
    assert.equal(says('mon, wed, fri'), 'every Mon, Wed, Fri');
  });

  it('reads weekdays and weekends', () => {
    for (const t of ['weekdays', 'weekday', 'every weekday', 'mon-fri', 'monday to friday', 'working days', 'business days', 'work days']) {
      assert.equal(says(t), 'weekdays', t);
    }
    // A weekend is both days unless the text says "once" (owner, 2026-11-21).
    for (const t of ['weekends', 'weekend', 'every weekend', 'on weekends', 'every weekend day', 'weekly on weekends', 'sat & sun', 'saturday and sunday']) {
      assert.equal(says(t), 'weekends', t);
    }
    assert.equal(says('mon to sun'), 'every day');
  });

  it('reads a weekday every N weeks', () => {
    for (const t of [
      'every 2 weeks on monday',
      'every 2 weeks, on monday',
      'monday every 2 weeks',
      'fortnightly on monday',
      'every fortnight on monday',
      'biweekly monday',
      'every other monday',
      'every other week on monday',
      'every second monday',
      'every 2nd week on mon',
    ]) {
      assert.deepEqual(parseRotation(t), { kind: 'weekly', everyWeeks: 2, weekdays: [1] }, t);
    }
    assert.equal(says('every 2 weeks on monday'), 'every 2 weeks on Mon');
    assert.deepEqual(parseRotation('every third friday'), { kind: 'weekly', everyWeeks: 3, weekdays: [5] });
    assert.deepEqual(parseRotation('every 3 weeks on tue and thu'), { kind: 'weekly', everyWeeks: 3, weekdays: [2, 4] });
  });
});

describe('parseRotation — days of the month', () => {
  it('reads a day of the month', () => {
    for (const t of [
      '1st',
      'the 1st',
      'every 1st',
      'every 1st of the month',
      '1st of each month',
      'first of the month',
      'monthly on the 1st',
      'every month on the 1st',
      'first day of the month',
      'day 1',
      'the 1',
    ]) {
      assert.deepEqual(parseRotation(t), { kind: 'monthly', everyMonths: 1, days: [{ on: 'date', day: 1 }] }, t);
    }
    assert.equal(says('1st'), '1st of the month');
    assert.equal(says('the 15'), '15th of the month');
    assert.equal(says('every 15th day of the month'), '15th of the month');
    assert.equal(says('1st and 15th'), '1st, 15th of the month');
    assert.equal(says('22nd'), '22nd of the month');
  });

  it('keeps a bare number as days, not a date', () => {
    assert.equal(says('15'), 'every 15 days');
  });

  it('reads the last day of the month', () => {
    for (const t of ['last day of the month', 'last day', 'end of month', 'end of the month', 'eom', 'month end', 'the last day of each month']) {
      assert.equal(says(t), 'last day of the month', t);
    }
  });

  it('reads the nth weekday of the month', () => {
    for (const t of ['first saturday of the month', '1st sat', 'first saturday', 'every first saturday', 'every month on the first saturday', 'the first Saturday of each month']) {
      assert.equal(says(t), '1st Sat of the month', t);
    }
    assert.equal(says('second tuesday'), '2nd Tue of the month');
    assert.equal(says('every second tuesday of the month'), '2nd Tue of the month');
    assert.equal(says('last friday'), 'last Fri of the month');
    assert.equal(says('last friday of the month'), 'last Fri of the month');
    assert.equal(says('first and third monday'), '1st Mon, 3rd Mon of the month');
    assert.equal(says('last weekday of the month'), 'last weekday of the month');
    assert.equal(says('last working day of the month'), 'last weekday of the month');
    assert.equal(says('first weekday of the month'), '1st weekday of the month');
    assert.equal(says('first Friday of the month'), '1st Fri of the month');
    assert.equal(says('first and last friday of the month'), '1st Fri, last Fri of the month');
  });

  it('reads every N months', () => {
    assert.equal(says('every 3 months on the 1st'), '1st, every 3 months');
    assert.equal(says('quarterly on the 1st'), '1st, every 3 months');
    assert.equal(says('every 2 months on the first monday'), '1st Mon, every 2 months');
    assert.equal(says('first friday of every 2 months'), '1st Fri, every 2 months');
    assert.equal(says('the 1st of every 3 months'), '1st, every 3 months');
    assert.equal(says('last day of every other month'), 'last day, every 2 months');
  });

  it('reads a date of the year', () => {
    for (const t of ['3 march', 'march 3', 'March 3rd', '3rd of march', 'every 3rd of march', 'mar 3']) {
      assert.equal(says(t), 'every 3 Mar', t);
    }
    assert.equal(says('jan 1 and jul 1'), 'every 1 Jan, 1 Jul');
    assert.equal(says('first monday of january'), 'every 1st Mon of Jan');
    assert.equal(says('every january'), 'every 1 Jan');
  });
});

describe('nextRotationDate — intervals', () => {
  it('counts an interval from the review, to the second', () => {
    const next = nextRotationDate(parseRotation('5'), SAT_14_NOV)!;
    assert.equal(next.date, SAT_14_NOV + 5 * 86_400_000);
    assert.equal(next.days, 5);
  });

  it('keeps 0 due today', () => {
    assert.deepEqual(nextRotationDate(parseRotation('0'), SAT_14_NOV), { date: SAT_14_NOV, days: 0 });
  });

  it('adds calendar months, staying inside the month', () => {
    assert.equal(lands('1 month', SAT_14_NOV), '2026-12-14');
    assert.equal(lands('6 months', at(2026, 8, 31)), '2027-02-28');
    assert.equal(lands('yearly', SAT_14_NOV), '2027-11-14');
    assert.equal(nextRotationDate(parseRotation('1 month'), SAT_14_NOV)!.days, 30);
  });

  it('gives no date for no rotation', () => {
    assert.equal(nextRotationDate(parseRotation(''), SAT_14_NOV), null);
    assert.equal(nextRotationDate(parseRotation('default'), SAT_14_NOV), null);
  });
});

describe('nextRotationDate — days of the week', () => {
  it('lands on the next such day, never today', () => {
    assert.equal(lands('sunday', SAT_14_NOV), '2026-11-15');
    assert.equal(lands('sunday', at(2026, 11, 15)), '2026-11-22');
    assert.equal(lands('saturday', SAT_14_NOV), '2026-11-21');
    assert.equal(nextRotationDate(parseRotation('sunday'), SAT_14_NOV)!.days, 1);
  });

  it('keeps the time of day of the review', () => {
    const next = new Date(nextRotationDate(parseRotation('sunday'), SAT_14_NOV)!.date);
    assert.equal(next.getHours(), 21);
    assert.equal(next.getMinutes(), 30);
  });

  it('skips the weekend for weekdays, and the week for weekends', () => {
    assert.equal(lands('weekdays', at(2026, 11, 13)), '2026-11-16'); // Fri -> Mon
    assert.equal(lands('weekdays', SAT_14_NOV), '2026-11-16');
    assert.equal(lands('weekdays', at(2026, 11, 16)), '2026-11-17');
    assert.equal(lands('weekends', SAT_14_NOV), '2026-11-15');
    assert.equal(lands('weekends', at(2026, 11, 15)), '2026-11-21');
    assert.equal(lands('mon, wed, fri', SAT_14_NOV), '2026-11-16');
    assert.equal(lands('mon, wed, fri', at(2026, 11, 16)), '2026-11-18');
  });

  it('keeps the rhythm of "every 2 weeks" when a review is late', () => {
    const rule = 'every 2 weeks on monday';
    const dueMon2Nov = at(2026, 11, 2, 0, 0);
    // The owner's example: due Mon 2 Nov, reviewed Wed 4 Nov -> Mon 16 Nov.
    assert.equal(lands(rule, at(2026, 11, 4), dueMon2Nov), '2026-11-16');
    // On time.
    assert.equal(lands(rule, at(2026, 11, 2), dueMon2Nov), '2026-11-16');
    // A week late, on the off Monday: still the 16th, not the 23rd.
    assert.equal(lands(rule, at(2026, 11, 9), dueMon2Nov), '2026-11-16');
    // More than one round late: the series goes on — 2, 16, 30.
    assert.equal(lands(rule, at(2026, 11, 17), dueMon2Nov), '2026-11-30');
  });

  it('starts a fresh series when the due date is not a day of the rule', () => {
    const rule = 'every 2 weeks on monday';
    assert.equal(lands(rule, SAT_14_NOV, at(2026, 11, 5, 0, 0)), '2026-11-16'); // due on a Thursday
    assert.equal(lands(rule, SAT_14_NOV), '2026-11-16'); // no due date known
  });

  it('counts weeks from Monday for a rule with several days', () => {
    // Due Thu 5 Nov under "every 2 weeks on mon and thu": that week is on, the next is off.
    const rule = 'every 2 weeks on mon and thu';
    const dueThu5Nov = at(2026, 11, 5, 0, 0);
    assert.equal(lands(rule, at(2026, 11, 5), dueThu5Nov), '2026-11-16');
    assert.equal(lands(rule, at(2026, 11, 16), dueThu5Nov), '2026-11-19');
  });
});

describe('nextRotationDate — days of the month', () => {
  it('lands on the next such date', () => {
    assert.equal(lands('1st', SAT_14_NOV), '2026-12-01');
    assert.equal(lands('1st', at(2026, 12, 1)), '2027-01-01');
    assert.equal(lands('1st and 15th', SAT_14_NOV), '2026-11-15');
    assert.equal(lands('1st and 15th', at(2026, 11, 15)), '2026-12-01');
  });

  it('uses the last day of a month that is too short', () => {
    assert.equal(lands('31st', SAT_14_NOV), '2026-11-30');
    assert.equal(lands('31st', at(2026, 11, 30)), '2026-12-31');
    assert.equal(lands('30th', at(2027, 2, 1)), '2027-02-28');
    assert.equal(lands('last day of the month', SAT_14_NOV), '2026-11-30');
    assert.equal(lands('last day of the month', at(2027, 2, 1)), '2027-02-28');
    assert.equal(lands('last day of the month', at(2028, 2, 1)), '2028-02-29');
  });

  it('finds the nth weekday of the month', () => {
    assert.equal(lands('first saturday of the month', SAT_14_NOV), '2026-12-05');
    assert.equal(lands('first saturday of the month', at(2026, 12, 5)), '2027-01-02');
    assert.equal(lands('last friday', SAT_14_NOV), '2026-11-27');
    assert.equal(lands('second tuesday', SAT_14_NOV), '2026-12-08');
    assert.equal(lands('first and third monday', SAT_14_NOV), '2026-11-16');
    assert.equal(lands('first and third monday', at(2026, 11, 16)), '2026-12-07');
  });

  it('finds the first and last working day of the month', () => {
    assert.equal(lands('last weekday of the month', SAT_14_NOV), '2026-11-30'); // a Monday
    assert.equal(lands('last weekday of the month', at(2027, 1, 1)), '2027-01-29'); // 31 Jan is a Sunday
    assert.equal(lands('first weekday of the month', at(2026, 7, 20)), '2026-08-03'); // 1 Aug is a Saturday
  });

  it('keeps the rhythm of "every 3 months"', () => {
    const rule = 'every 3 months on the 1st';
    assert.equal(lands(rule, SAT_14_NOV, at(2026, 10, 1, 0, 0)), '2027-01-01'); // Oct, Jan, Apr …
    assert.equal(lands(rule, SAT_14_NOV, at(2026, 10, 20, 0, 0)), '2026-12-01'); // no rhythm yet
  });

  it('lands on a date of the year', () => {
    assert.equal(lands('3 march', SAT_14_NOV), '2027-03-03');
    assert.equal(lands('3 march', at(2027, 3, 3)), '2028-03-03');
    assert.equal(lands('feb 30', SAT_14_NOV), '2027-02-28');
    assert.equal(lands('first monday of january', SAT_14_NOV), '2027-01-04');
    assert.equal(lands('jan 1 and jul 1', SAT_14_NOV), '2027-01-01');
  });
});

// Found by the adversarial review of 2026-11-15; each was run against the code before the fix.
describe('review of 2026-11-15', () => {
  it('does not take the name of an Object property for a word it knows', () => {
    // `'constructor' in {}` is true: these read as a weekday, threw, or never returned.
    for (const t of ['constructor', '__proto__', 'valueOf', 'hasOwnProperty', '5constructor', 'constructor to monday', 'constructor-monday', 'toString friday']) {
      assert.equal(kind(t), 'invalid', t);
    }
  });

  it('reads a comma between digits only where it can mean one thing', () => {
    const days = (t: string) => (parseRotation(t) as Extract<RotationRule, { kind: 'interval' }>).days;
    assert.equal(days('1,000 days'), 1000); // digit groups, as before 2026-11-14
    assert.equal(days('1,000'), 1000);
    assert.equal(days('12,500 days'), 12500);
    assert.equal(days('1,5 weeks'), 10.5); // a decimal comma, directly before a unit
    for (const t of ['1,15', '10,5', '1, 15', '1,5', '3,10 march']) assert.equal(kind(t), 'invalid', t);
    assert.equal(says('1st,15th'), '1st, 15th of the month');
  });

  it('reads compound durations however they are joined', () => {
    const days = (t: string) => (parseRotation(t) as Extract<RotationRule, { kind: 'interval' }>).days;
    assert.equal(days('1 week and 2 days'), 9);
    assert.equal(days('2 weeks and 3 days'), 17);
    assert.equal(days('a week and a day'), 8);
    assert.equal(days('two weeks and three days'), 17);
    assert.equal(days('1w2d'), 9);
    assert.equal(days('1d12h'), 1.5);
    assert.equal(days('.5w'), 3.5);
    assert.equal(says('1 week and 2 days'), 'every 1 week 2 days');
    // … and still refuses what is not a duration
    for (const t of ['a', 'an', 'and', '1w2x', 'two', '2 weeks and 3']) assert.equal(kind(t), 'invalid', t);
  });

  it('reads 0 of anything as always due, and a unit on its own as one of it', () => {
    for (const t of ['0', '0 days', '0 weeks', '0 months', '0 years']) {
      assert.deepEqual(parseRotation(t), { kind: 'interval', days: 0, label: 'always due' }, t);
    }
    assert.equal(says('day'), 'every day');
    assert.equal(says('week'), 'every week');
    assert.equal(says('month'), 'every month');
    assert.equal(says('year'), 'every year');
    assert.equal(kind('days'), 'invalid');
  });

  it('reads "second last" as the one before the last', () => {
    for (const t of ['second last friday', 'second-last friday', 'second to last friday of the month', '2nd last friday', 'next to last friday', 'penultimate friday']) {
      assert.equal(says(t), '2nd-last Fri of the month', t);
    }
    // November 2026: Fridays on 6, 13, 20, 27; it ends on Monday the 30th.
    assert.equal(lands('second last friday', SAT_14_NOV), '2026-11-20');
    assert.equal(lands('second last friday', at(2026, 11, 20)), '2026-12-18'); // December: 4, 11, 18, 25
    assert.equal(lands('second last weekday of the month', SAT_14_NOV), '2026-11-27');
    assert.equal(lands('last and second last friday', SAT_14_NOV), '2026-11-20');
    // "second" and "last" as two days still works when they are written as two
    assert.equal(says('second and last friday'), '2nd Fri, last Fri of the month');
    // … and it is a weekday of the month, nothing else
    for (const t of ['second last day of the month', 'second last march', 'every second last week']) {
      assert.equal(kind(t), 'invalid', t);
    }
  });

  it('gives every rule it accepts a date', () => {
    // Was: no date within 12 years -> the scheduler decided, without a word.
    assert.equal(lands('fifth monday of february', SAT_14_NOV), '2044-02-29');
    // A skip is at most ten years, so one period always fits the search.
    assert.equal(kind('every 520 weeks on monday'), 'weekly');
    assert.equal(kind('every 521 weeks on monday'), 'invalid');
    assert.equal(kind('every 120 months on the 1st'), 'monthly');
    assert.equal(kind('every 121 months on the 1st'), 'invalid');
    // Due and reviewed on Monday 2 Nov: the next one is a whole period on.
    assert.equal(lands('every 520 weeks on monday', at(2026, 11, 2), at(2026, 11, 2, 0, 0)), '2036-10-20');
    assert.equal(lands('every 120 months on the 1st', at(2026, 11, 1), at(2026, 11, 1, 0, 0)), '2036-11-01');
  });

  it('counts whole days on the calendar, across a daylight-saving change', () => {
    // Sydney, 2026: clocks go back on Sunday 5 April (a 25-hour day) and forward on Sunday
    // 4 October (23 hours). `now + N × 24 h` landed on the same day, or two days on.
    const before = process.env.TZ;
    process.env.TZ = 'Australia/Sydney';
    try {
      const landing = (text: string, now: number) => {
        const next = nextRotationDate(parseRotation(text), now, now)!;
        const x = new Date(next.date);
        return `${ymd(next.date)} ${String(x.getHours()).padStart(2, '0')}:${String(x.getMinutes()).padStart(2, '0')} (${next.days})`;
      };
      assert.equal(landing('1', at(2026, 4, 5, 0, 30)), '2026-04-06 00:30 (1)');
      assert.equal(landing('1', at(2026, 10, 3, 23, 30)), '2026-10-04 23:30 (1)');
      assert.equal(landing('7', at(2026, 9, 27, 23, 30)), '2026-10-04 23:30 (7)');
      assert.equal(landing('2 weeks', at(2026, 3, 29, 0, 30)), '2026-04-12 00:30 (14)');
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  });
});

describe('the setting Weekend Days (2026-11-21)', () => {
  const friSat = { weekend: 'friday-saturday' as const };
  const landsFS = (text: string, now: number, due?: number) => {
    const next = nextRotationDate(parseRotation(text, friSat), now, due);
    return next ? ymd(next.date) : null;
  };
  const saysFS = (text: string) => describeRotation(parseRotation(text, friSat), friSat);

  it('reads Saturday and Sunday as the weekend unless told otherwise', () => {
    assert.deepEqual(parseRotation('weekends'), { kind: 'weekly', everyWeeks: 1, weekdays: [6, 0] });
    assert.deepEqual(parseRotation('weekends', { weekend: 'saturday-sunday' }), parseRotation('weekends'));
    assert.deepEqual(parseRotation('weekdays', { weekend: 'nonsense' }), parseRotation('weekdays'));
    assert.deepEqual(parseRotation('weekdays', { weekend: null }), parseRotation('weekdays'));
  });

  it('reads Friday and Saturday as the weekend, and Sunday to Thursday as the weekdays', () => {
    assert.deepEqual(parseRotation('weekends', friSat), { kind: 'weekly', everyWeeks: 1, weekdays: [5, 6] });
    assert.deepEqual(parseRotation('weekdays', friSat), { kind: 'weekly', everyWeeks: 1, weekdays: [1, 2, 3, 4, 0] });
    for (const t of ['weekdays', 'working days', 'every weekday', 'sun to thu']) assert.equal(saysFS(t), 'weekdays', t);
    for (const t of ['weekends', 'weekend', 'every weekend', 'fri & sat']) assert.equal(saysFS(t), 'weekends', t);
    // Named days are what they say: a set is called weekdays or weekends only when it is the setting's.
    assert.equal(saysFS('mon-fri'), 'every Mon, Tue, Wed, Thu, Fri');
    assert.equal(saysFS('sat & sun'), 'every Sat, Sun');
    assert.equal(saysFS('last weekday of the month'), 'last weekday of the month');
    assert.equal(saysFS('first weekend day of the month'), '1st weekend day of the month');
  });

  it('lands on the days of that weekend', () => {
    // 2026: 12 Nov is a Thursday, 13 a Friday, 14 a Saturday, 15 a Sunday.
    assert.equal(landsFS('weekdays', at(2026, 11, 12)), '2026-11-15'); // Thu -> Sun
    assert.equal(landsFS('weekdays', at(2026, 11, 13)), '2026-11-15'); // Fri -> Sun
    assert.equal(landsFS('weekends', SAT_14_NOV), '2026-11-20'); // Sat -> Fri
    assert.equal(landsFS('weekends', at(2026, 11, 15)), '2026-11-20'); // Sun -> Fri
    assert.equal(landsFS('last weekday of the month', SAT_14_NOV), '2026-11-30'); // a Monday: a weekday either way
    assert.equal(landsFS('last weekday of the month', at(2027, 1, 1)), '2027-01-31'); // a Sunday: a weekday here
  });
});

describe('weekdays counted, and once per period (2026-11-21, the owner\'s phrases)', () => {
  // 2026: Wed 18 Nov, Fri 20 Nov, Sat 21 Nov, Sun 22 Nov.
  const WED_18 = at(2026, 11, 18);
  const FRI_20 = at(2026, 11, 20);
  const SAT_21 = at(2026, 11, 21);
  const SUN_22 = at(2026, 11, 22);

  it('counts weekdays: "every 4 weekdays", "every 2 weekdays"', () => {
    assert.equal(says('Every 4 weekdays'), 'every 4 weekdays');
    assert.equal(says('every 4 working days'), 'every 4 weekdays');
    assert.equal(says('4 weekdays'), 'every 4 weekdays');
    assert.equal(says('every other weekday'), 'every 2 weekdays');
    assert.equal(says('every 1 weekday'), 'every weekday');
    assert.equal(lands('Every 4 weekdays', WED_18), '2026-11-24'); // Thu, Fri, Mon, Tue
    assert.equal(lands('Every 4 weekdays', FRI_20), '2026-11-26'); // Mon … Thu
    assert.equal(lands('Every 2 weekdays', WED_18), '2026-11-20');
    assert.equal(lands('Every 2 weekdays', FRI_20), '2026-11-24');
    assert.equal(lands('Every 2 weekdays', SAT_21), '2026-11-24');
    for (const t of ['every 0 weekdays', 'every 2.5 weekdays', 'every 3 weeks and 2 weekdays', 'once every 2 weekdays']) {
      assert.equal(kind(t), 'invalid', t);
    }
  });

  it('reads "once a week on weekdays" as a week on, then the next weekday', () => {
    assert.equal(says('Once a week on weekdays'), 'once a week, on a weekday');
    assert.equal(lands('Once a week on weekdays', WED_18), '2026-11-25');
    assert.equal(lands('Once a week on weekdays', FRI_20), '2026-11-27');
    assert.equal(lands('Once a week on weekdays', SAT_21), '2026-11-30'); // Sat 28 -> Mon 30
    assert.equal(says('once a fortnight on weekdays'), 'once a fortnight, on a weekday');
    assert.equal(says('once a month on weekends'), 'once a month, on a weekend day');
    assert.equal(lands('once a month on weekends', SAT_21), '2026-12-26'); // Mon 21 Dec -> Sat 26
  });

  it('reads a weekend as both days unless "once" is written', () => {
    for (const t of ['Every weekend', 'weekends', 'every week on the weekend']) {
      assert.equal(says(t), 'weekends', t);
      assert.equal(lands(t, WED_18), '2026-11-21', t);
      assert.equal(lands(t, SAT_21), '2026-11-22', t); // the Sunday of the same weekend
      assert.equal(lands(t, SUN_22), '2026-11-28', t);
    }
    for (const t of ['Once a week on weekends', 'once on a weekend', 'once a weekend']) {
      assert.equal(says(t), 'once a weekend', t);
      assert.equal(lands(t, WED_18), '2026-11-21', t);
      assert.equal(lands(t, SAT_21), '2026-11-28', t);
      assert.equal(lands(t, SUN_22), '2026-11-28', t);
    }
  });

  it('reads "every fortnight on the weekend" as both days of every other weekend, "once" as one', () => {
    for (const t of ['Every fortnight on weekend', 'every 2 weeks on weekends', 'every other weekend', 'every 2 weekends']) {
      assert.equal(says(t), 'every 2 weeks on weekends', t);
      assert.equal(lands(t, SAT_21, SAT_21), '2026-11-22', t); // its Sunday
      assert.equal(lands(t, SUN_22, SAT_21), '2026-12-05', t); // then the weekend two weeks on
    }
    for (const t of ['once a fortnight on weekends', 'once every other weekend', 'once every 2 weekends']) {
      assert.equal(says(t), 'once every other weekend', t);
      assert.equal(lands(t, SAT_21, SAT_21), '2026-12-05', t);
    }
    assert.equal(says('every 3 weekends'), 'every 3 weeks on weekends');
    assert.equal(says('once every 3 weekends'), 'once every 3 weekends');
  });

  it('leaves the other phrases as they were', () => {
    assert.equal(says('Every weekday'), 'weekdays');
    assert.equal(lands('Every weekday', FRI_20), '2026-11-23');
    assert.equal(says('Every 2 weeks on Saturday'), 'every 2 weeks on Sat');
    assert.equal(lands('Every 2 weeks on Saturday', SAT_21, SAT_21), '2026-12-05');
    assert.equal(says('once a week'), 'every week');
    assert.equal(says('once a week on monday'), 'every Mon');
    assert.equal(says('every 2 weeks on weekdays'), 'every 2 weeks on weekdays');
    assert.equal(lands('weekends', SAT_21), '2026-11-22'); // both days
  });

  it('follows the setting Weekend Days', () => {
    const friSat = { weekend: 'friday-saturday' as const };
    const landsFS = (text: string, now: number, due?: number) => {
      const next = nextRotationDate(parseRotation(text, friSat), now, due);
      return next ? ymd(next.date) : null;
    };
    assert.equal(landsFS('every 4 weekdays', FRI_20), '2026-11-25'); // Sun, Mon, Tue, Wed
    assert.equal(landsFS('once a weekend', WED_18), '2026-11-20'); // a Friday
    assert.equal(landsFS('once a weekend', SAT_21), '2026-11-27');
    assert.equal(landsFS('every weekend', FRI_20), '2026-11-21'); // both days: Saturday too
    assert.equal(landsFS('once a week on weekdays', FRI_20), '2026-11-29'); // Fri 27, Sat 28 -> Sun 29
  });
});

describe('"once" is never dropped (2026-11-21, the owner\'s "Weekdays once")', () => {
  const SAT_21 = at(2026, 11, 21);

  it('does not understand several days a week, month or year with nothing to make them one', () => {
    for (const t of [
      'Weekdays once',
      'once on weekdays',
      'once weekdays',
      'every weekday once',
      'once on mon and fri',
      'once on weekdays and weekends',
      'once every other mon, fri',
      'once a month on the 1st and 15th',
      'once a month on the first and third monday',
      'once a month on the first monday and friday',
      'once a year on 3 march and 4 april',
    ]) {
      assert.equal(kind(t), 'invalid', t);
    }
  });

  it('reads a length and days of the week as the length, then the first of those days', () => {
    assert.equal(says('once a week on mon, wed, fri'), 'once a week, on Mon, Wed or Fri');
    assert.equal(lands('once a week on mon, wed, fri', SAT_21), '2026-11-30'); // Sat 28 -> Mon 30
    assert.equal(says('once a fortnight on tue or thu'), 'once a fortnight, on Tue or Thu');
    assert.equal(lands('once a fortnight on tue or thu', SAT_21), '2026-12-08'); // Sat 5 Dec -> Tue 8
    assert.equal(says('once every 2 weeks on mon, wed'), 'once a fortnight, on Mon or Wed');
    assert.equal(says('once a month on monday'), 'once a month, on Mon');
    assert.equal(lands('once a month on monday', SAT_21), '2026-12-21'); // Mon 21 Dec
    assert.equal(says('once a day on weekdays'), 'once a day, on a weekday');
    assert.equal(lands('once a day on weekdays', SAT_21), '2026-11-23');
  });

  it('reads "once a day" as every day', () => {
    for (const t of ['once a day', 'once per day']) {
      assert.deepEqual(parseRotation(t), { kind: 'interval', days: 1, label: 'every day' }, t);
    }
  });

  it('keeps every "once" that already names one day in each period', () => {
    assert.equal(says('once on monday'), 'every Mon');
    assert.equal(says('once a week on monday'), 'every Mon');
    assert.equal(says('once a fortnight on monday'), 'every 2 weeks on Mon');
    assert.equal(says('once a month on the 1st'), '1st of the month');
    assert.equal(says('once a month on the first weekday'), '1st weekday of the month');
    assert.equal(says('once a year'), 'every year');
    assert.equal(says('once a week on weekdays'), 'once a week, on a weekday');
    assert.equal(says('once on a weekend'), 'once a weekend');
    assert.equal(says('weekends once'), 'once a weekend');
  });
});

describe('rotationPeriodDays and rotationGroup (2026-11-24, the table)', () => {
  const period = (t: string) => rotationPeriodDays(parseRotation(t));
  const group = (t: string) => rotationGroup(parseRotation(t));

  it('gives none and not understood no period and no group', () => {
    assert.equal(period(''), null);
    assert.equal(period('mnday'), null);
    assert.equal(group(''), null);
    assert.equal(group('mnday'), null);
  });

  it('gives a length its days', () => {
    assert.equal(period('5'), 5);
    assert.equal(period('2 weeks'), 14);
    assert.equal(period('0'), 0);
    assert.equal(Math.round(period('6 months')!), 183);
    assert.equal(group('5 days'), 'every');
    assert.equal(group('6 months'), 'every');
  });

  it('spreads a week, a month or a year over the days it names', () => {
    assert.equal(period('mon, wed, fri'), 7 / 3);
    assert.equal(period('weekdays'), 7 / 5);
    assert.equal(period('every 2 weeks on monday'), 14);
    assert.equal(period('once a weekend'), 7);
    assert.equal(period('every 4 weekdays'), (7 * 4) / 5);
    assert.equal(period('once a week on weekdays'), 7);
    assert.equal(Math.round(period('1st and 15th')!), 15);
    assert.equal(Math.round(period('last friday')!), 30);
    assert.equal(Math.round(period('3 march')!), 365);
    assert.equal(group('weekdays'), 'week');
    assert.equal(group('every 4 weekdays'), 'week');
    assert.equal(group('once a week on weekdays'), 'week');
    assert.equal(group('1st'), 'month');
    assert.equal(group('3 march'), 'year');
  });

  it('orders the usual rules from often to seldom', () => {
    const texts = ['3 march', 'monthly', '1st and 15th', 'every 2 weeks on monday', 'sunday', 'weekdays', '1'];
    const sorted = [...texts].sort((a, b) => period(a)! - period(b)!);
    assert.deepEqual(sorted, ['1', 'weekdays', 'sunday', 'every 2 weeks on monday', '1st and 15th', 'monthly', '3 march']);
  });
});

describe('a weekend of the month (2026-12-30, owner request)', () => {
  const friSat = { weekend: 'friday-saturday' as const };
  /** The next `n` days it comes back on, each reviewed on its day at 21:30; from 30 December 2026. */
  const days = (text: string, n: number, o: { from?: number; weekend?: typeof friSat } = {}) => {
    const rule = parseRotation(text, o.weekend);
    const out: string[] = [];
    let now = o.from ?? at(2026, 12, 30);
    for (let i = 0; i < n; i++) {
      const next = nextRotationDate(rule, now, now);
      if (!next) return ['none'];
      now = next.date;
      out.push(ymd(now).slice(2));
    }
    return out;
  };

  it('is both its days', () => {
    for (const t of ['first weekend of the month', '1st weekend of the month', 'first weekend of every month', 'every first weekend', 'the first week-end of each month', 'on the first weekend']) {
      assert.deepEqual(days(t, 6), ['27-01-02', '27-01-03', '27-02-06', '27-02-07', '27-03-06', '27-03-07'], t);
      assert.equal(says(t), '1st weekend of the month', t);
    }
  });

  it('is its first day with "once"', () => {
    for (const t of ['once on the first weekend of the month', 'first weekend of the month once', 'once a month on the first weekend']) {
      assert.deepEqual(days(t, 4), ['27-01-02', '27-02-06', '27-03-06', '27-04-03'], t);
      assert.equal(says(t), 'once on the 1st weekend of the month', t);
    }
  });

  // Owner: "make it count the sunday as the first weekend if the month start on a sunday". August 2027 does; July ends on
  // a Saturday.
  it('is that Sunday alone in a month that starts on a Sunday, and the second is the one after it', () => {
    const july = { from: at(2027, 7, 20) };
    assert.deepEqual(days('first weekend of the month', 3, july), ['27-08-01', '27-09-04', '27-09-05']);
    assert.deepEqual(days('once on the first weekend of the month', 2, july), ['27-08-01', '27-09-04']);
    assert.deepEqual(days('second weekend of the month', 3, july), ['27-08-07', '27-08-08', '27-09-11']);
  });

  it('is that Saturday alone, as the last, in a month that ends on a Saturday', () => {
    assert.deepEqual(days('last weekend of the month', 4, { from: at(2027, 7, 26) }), ['27-07-31', '27-08-28', '27-08-29', '27-09-25']);
    assert.deepEqual(days('second last weekend of the month', 2, { from: at(2027, 7, 20) }), ['27-07-24', '27-07-25']);
  });

  it('can be any of the five, several, of some months or of one', () => {
    assert.deepEqual(days('first and third weekend of the month', 5), ['27-01-02', '27-01-03', '27-01-16', '27-01-17', '27-02-06']);
    assert.equal(says('first and third weekend of the month'), '1st weekend, 3rd weekend of the month');
    assert.deepEqual(days('fifth weekend of the month', 3), ['27-01-30', '27-01-31', '27-05-29']); // not every month has one
    assert.deepEqual(days('first weekend of every 3 months', 4), ['27-01-02', '27-01-03', '27-04-03', '27-04-04']);
    assert.equal(says('first weekend of every 3 months'), '1st weekend, every 3 months');
    assert.deepEqual(days('first weekend of january', 3), ['27-01-02', '27-01-03', '28-01-01']);
    assert.equal(says('first weekend of january'), 'every 1st weekend of Jan');
    assert.equal(says('once on the first weekend of january'), 'once on the 1st weekend of Jan');
  });

  it('without "of the month", every second or third one is counted in weeks, as every second tuesday is', () => {
    assert.equal(says('every second weekend'), 'every 2 weeks on weekends');
    assert.equal(says('every second weekend of the month'), '2nd weekend of the month');
  });

  it('is Friday and Saturday where the setting says so; a month that starts on a Saturday has that one', () => {
    assert.deepEqual(days('first weekend of the month', 4, { weekend: friSat }), ['27-01-01', '27-01-02', '27-02-05', '27-02-06']);
    assert.deepEqual(days('first weekend of the month', 3, { weekend: friSat, from: at(2027, 4, 20) }), ['27-05-01', '27-06-04', '27-06-05']);
    assert.equal(describeRotation(parseRotation('first weekend of the month', friSat), friSat), '1st weekend of the month');
  });

  it('comes round whatever day it is reviewed on, also late', () => {
    assert.equal(lands('first weekend of the month', at(2027, 1, 2), at(2027, 1, 2)), '2027-01-03'); // Saturday: the Sunday
    assert.equal(lands('first weekend of the month', at(2027, 1, 3), at(2027, 1, 3)), '2027-02-06');
    assert.equal(lands('first weekend of the month', at(2027, 1, 13), at(2027, 1, 2)), '2027-02-06');
    assert.equal(lands('once on the first weekend of the month', at(2027, 1, 3), at(2027, 1, 2)), '2027-02-06'); // done on the Sunday
  });

  it('"once" with two weekends in a month is not understood, as with any two days', () => {
    for (const t of ['once on the first and third weekend of the month', 'once a month on the first and last weekend']) assert.equal(kind(t), 'invalid', t);
  });

  it('is counted by the table as two days a month, or one', () => {
    assert.equal(rotationPeriodDays(parseRotation('first weekend of the month'))!.toFixed(1), '15.2');
    assert.equal(rotationPeriodDays(parseRotation('once on the first weekend of the month'))!.toFixed(1), '30.4');
    assert.equal(rotationGroup(parseRotation('first weekend of the month')), 'month');
  });

  it('is no other rule when it is read back as it is shown; nor are days that were named', () => {
    for (const t of [
      'first weekend of the month', 'once on the first weekend of the month', 'last weekend of the month', 'second last weekend of the month',
      'first and third weekend of the month', 'first weekend of every 3 months', 'once on the first weekend of every 3 months',
      'first weekend of january', 'once on the last weekend of june', 'first weekend day of the month',
      // These two were shown as "1st weekends of the month" and "1st weekdays of the month".
      'first saturday and sunday of the month', 'first mon, tue, wed, thu and fri of the month', 'first sat and sun of january',
    ]) {
      for (const o of [undefined, friSat]) {
        const rule = parseRotation(t, o);
        assert.notEqual(rule.kind, 'invalid', t);
        assert.deepEqual(parseRotation(describeRotation(rule, o), o), rule, `${t} → ${describeRotation(rule, o)}`);
      }
    }
    assert.equal(says('first saturday and sunday of the month'), '1st Sat, Sun of the month');
  });
});

describe('the help for a Rotation that was not understood', () => {
  it('gives only examples that are understood', () => {
    for (const help of [ROTATION_HELP, ROTATION_HELP_SHORT]) {
      const examples = help.split('Examples: ')[1].split('. ')[0].split(' · ');
      assert.ok(examples.length >= 5);
      for (const example of examples) assert.notEqual(parseRotation(example).kind, 'invalid', example);
    }
  });

  it("fits Next's hover tip: two lines of 60 characters", () => {
    assert.ok(`Next (normal schedule): ${ROTATION_HELP_SHORT}`.length <= 120);
  });
});

describe('texts that were taken for another rule (2026-12-28, the second review)', () => {
  const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12).getTime();
  const NOW = at(2026, 11, 18); // a Wednesday
  /** The next dates of `text`, each reviewed on time. */
  const series = (text: string, count: number) => {
    const out: string[] = [];
    let now = NOW;
    let due: number | null = null;
    for (let i = 0; i < count; i++) {
      const next = nextRotationDate(parseRotation(text), now, due);
      if (!next) return ['not understood'];
      now = due = next.date;
      out.push(new Date(now).toDateString().slice(0, 10));
    }
    return out;
  };
  const words = (text: string) => describeRotation(parseRotation(text));
  const refused = (...texts: string[]) => {
    for (const text of texts) assert.equal(parseRotation(text).kind, 'invalid', `${text}: ${words(text)}`);
  };

  it('how often is not how long', () => {
    refused('2 per week', '2 a week', '2/week', '3 days a week', '3 per month', '3 a day', '10 days a month', '1 week a month', '1 month a year');
    for (const text of ['1 per week', 'one a week', '1 day a week', 'a day a week']) assert.equal(words(text), 'every week', text);
    assert.equal(words('1 day a week on monday'), 'every Mon');
    assert.equal(words('a week and a day'), 'every 1 week 1 day');
  });

  it('“every second weekday” counts weekdays, as “every other weekday” does', () => {
    for (const [text, same] of [['every second weekday', 'every other weekday'], ['every third weekday', 'every 3 weekdays'], ['every 4th working day', 'every 4 working days']])
      assert.deepEqual(parseRotation(text), parseRotation(same), text);
    assert.equal(words('second weekday of the month'), '2nd weekday of the month');
    assert.equal(words('every second friday'), 'every 2 weeks on Fri');
  });

  it('a weekend day of the month is one day, unlike a weekend; and a weekend beside another day is not understood', () => {
    refused('first monday and first weekend', 'first weekend and monday', 'first weekday and weekend of the month');
    assert.deepEqual(series('first weekend day of the month', 1), ['Sat Dec 05']);
  });

  it('a week of the month is not every n weeks', () => refused('first week of the month', 'second week of the month', 'first week of every month'));

  it('one day with several months holds for each of them', () => {
    for (const text of ['15th of january, april, july and october', '15 jan, apr, jul, oct'])
      assert.deepEqual(series(text, 4), ['Fri Jan 15', 'Thu Apr 15', 'Thu Jul 15', 'Fri Oct 15'], text);
    assert.equal(words('1st and 15th of january and july'), 'every 1 Jan, 15 Jan, 1 Jul, 15 Jul');
    assert.equal(words('march and june'), 'every 1 Mar, 1 Jun');
  });

  it('two days with a word each are not both words for both days', () => {
    refused('first monday and last friday', 'monday and every other friday', 'every monday and every second friday', 'monday and first friday');
    assert.equal(words('first monday and first friday'), '1st Mon, Fri of the month');
    assert.equal(words('first and third monday'), '1st Mon, 3rd Mon of the month');
    assert.equal(words('every other monday and every other friday'), 'every 2 weeks on Mon, Fri');
  });

  it('“2nd & last” is two of them, “second last” one, and “third last” none', () => {
    assert.equal(words('2nd & last friday'), '2nd Fri, last Fri of the month');
    assert.equal(words('second-to-last friday'), '2nd-last Fri of the month');
    refused('third last friday');
  });

  it('“1y6m” is not one year and six minutes', () => refused('1y6m', '1 year 6m', '2w 3m'));

  it('the words a rule is shown in are that rule', () => {
    for (const text of ['once every 3 weeks on tue or thu', 'once every 2 months on monday', '0', '1st and last day of the month', '15th, last day of the month', 'every 2 weekdays'])
      assert.deepEqual(parseRotation(words(text)), parseRotation(text), `${text} is shown as “${words(text)}”`);
  });

  it('two days of one week of the month are two', () => {
    assert.ok(rotationPeriodDays(parseRotation('first monday and tuesday'))! < 16);
  });
});

describe('the third review (2026-12-30)', () => {
  const words = (text: string) => describeRotation(parseRotation(text)) || 'not understood';

  it('two days with a month each are those two, not both days in both months', () => {
    for (const [t, shown] of [
      ['last weekend of march and first weekend of october', 'every last weekend of Mar, 1st weekend of Oct'],
      ['first monday of january and last monday of july', 'every 1st Mon of Jan, last Mon of Jul'],
      ['1st weekend jan, 2nd weekend jul', 'every 1st weekend of Jan, 2nd weekend of Jul'],
      ['first monday of january and first tuesday of july', 'every 1st Mon of Jan, 1st Tue of Jul'],
      ['first weekend of march and first weekend day of october', 'every 1st weekend of Mar, 1st weekend day of Oct'],
      ['first and third mon and fri of january', 'every 1st, 3rd Mon, Fri of Jan'],
      ['january first monday', 'every 1st Mon of Jan'],
    ]) assert.equal(words(t), shown, t);
    // … and with something left over nothing is guessed.
    for (const t of ['first monday of january and friday of july', 'first monday of january and last friday', 'first weekend of january and weekends', 'first monday of january and 3 march', 'january first monday, july last monday'])
      assert.equal(words(t), 'not understood', t);
    assert.equal(words('first monday of january and first monday of july'), 'every 1st Mon of Jan, 1st Mon of Jul');
    assert.equal(words('first weekend of january and july'), 'every 1st weekend of Jan, 1st weekend of Jul');
    assert.equal(words('first and last monday of january and july'), 'every 1st Mon of Jan, last Mon of Jan, 1st Mon of Jul, last Mon of Jul');
    // Days of the month can have a month each.
    assert.equal(words('first day of march and last day of october'), 'every 1 Mar, last day of Oct');
    assert.equal(words('last day of march and september'), 'every last day of Mar, last day of Sep');
  });

  it('“of the month” is not dropped where nothing says which one', () => {
    for (const t of ['friday of the month', 'weekend of the month', 'once on a weekend of the month', 'weekdays of the month']) assert.equal(words(t), 'not understood', t);
    assert.equal(words('once a month on monday'), 'once a month, on Mon');
    assert.equal(words('monthly on the first friday'), '1st Fri of the month');
  });

  it('a weekend beside a weekend day keeps both its days, or is refused', () => {
    assert.equal(words('first weekend and second weekend day'), 'not understood');
    assert.equal(words('first and second weekend day of the month'), '1st weekend day, 2nd weekend day of the month');
  });

  it('whatever is understood is shown in words that are the same rule', () => {
    const days = ['monday', 'mon, wed, fri', 'saturday', 'sat and sun', 'fri and sat', 'weekdays', 'weekends', 'weekend', 'weekday', 'weekdays and weekends', 'mon to sun', 'mon to thu', 'weekend day'];
    const lengths = ['', 'every ', 'every other ', 'every second ', 'weekly on ', 'every 2 weeks on ', 'every 3 weeks on ', 'once a week on ', 'once a fortnight on ', 'once every 3 weeks on ', 'once a month on ', 'once every 2 months on ', 'once every 5 days on ', 'every 4 ', 'once on a '];
    const which = ['first ', 'last ', 'second last ', 'first and third ', '2nd, 4th ', 'once on the first ', 'every third '];
    const of = ['', ' of the month', ' of every 3 months', ' of january', ' of january and july', ' every 2 years'];
    const dates = ['1st', '1st and 15th', '15th, last day', '1st and last day', 'last day', 'day 15', 'the 31', '3 march', 'march and june', '1st and 15th of january and july', '1st and last day of march', 'first day of march and last day of october'];
    const texts = [
      ...lengths.flatMap((l) => days.map((d) => l + d)),
      ...which.flatMap((w) => days.flatMap((d) => of.map((o) => w + d + o))),
      ...dates.flatMap((d) => ['', 'every ', 'once a month on the ', 'once on '].flatMap((l) => of.map((o) => l + d + o))),
      ...['5', '0', '1', '10 days', '3 weeks', '1.5 weeks', '1 week 2 days', '2 months', '1 year', 'quarterly', 'fortnightly', 'twice a month', 'every 90 days'],
    ];
    let understood = 0;
    const wrong: string[] = [];
    for (const options of [undefined, { weekend: 'friday-saturday' as const }])
      for (const text of texts) {
        const rule = parseRotation(text, options);
        if (rule.kind === 'none' || rule.kind === 'invalid') continue;
        understood++;
        const shown = describeRotation(rule, options);
        if (shown === 'every day') continue; // all seven days, or a length of one: the same dates
        try { assert.deepEqual(parseRotation(shown, options), rule); } catch { wrong.push(`${text} → ${shown} → ${describeRotation(parseRotation(shown, options), options) || 'not understood'}`); }
      }
    assert.deepEqual([...new Set(wrong)], []);
    assert.ok(understood > 600, `${understood}`);
  });

  // From here on, a rule that skips weeks: Monday 11 January 2027 is in the rhythm, the 4th and the 18th are not.
  const MON = at(2027, 1, 11, 0, 0), WED = at(2026, 12, 30, 0, 0);
  const next = (due: number, history: any[], now: number, rotation = 'every 2 weeks on monday') => ymd(nextByRotation({ rotation, nextRepDate: due, history }, undefined, now)!.date);
  const moved = (from: number, over = {}) => ({ date: from - 1, scheduled: from, keepsInterval: true, ...over });

  it('a day picked once does not move “every 2 weeks on monday” into the other weeks', () => {
    assert.equal(next(MON, [], MON), '2027-01-25');
    assert.equal(next(WED, [], WED + 1), '2027-01-04', 'the rule has just been written: at the next Monday');
    assert.equal(next(WED, [moved(MON, { eventType: 'rescheduledInEditor' })], WED + 1), '2027-01-11', 'moved in the table');
    assert.equal(next(WED, [moved(MON), moved(at(2027, 1, 5))], WED + 1), '2027-01-11', 'moved twice');
    assert.equal(next(WED, [moved(MON), { date: 1, scheduled: 1, eventType: 'priorityChange' }], WED + 1), '2027-01-11', 'and its priority changed since');
    assert.equal(next(WED, [{ date: 1, scheduled: 1, interval: 14, skippedFrom: MON }], WED + 1), '2027-01-11', 'skipped to another day');
    assert.equal(next(at(2027, 1, 14), [{ date: 1, scheduled: 1, skippedFrom: MON }, moved(at(2027, 1, 13))], at(2027, 1, 14)), '2027-01-25', 'skipped, then picked at a review');
  });

  it('a date chosen for good does start it anew, and so does another review', () => {
    assert.equal(next(at(2027, 1, 18, 0), [moved(MON), { date: 1, scheduled: 1, eventType: 'manualDateReset' }], at(2027, 1, 18)), '2027-02-01');
    assert.equal(next(at(2027, 1, 18, 0), [moved(MON), { date: 1, scheduled: 1, interval: 14 }], at(2027, 1, 18)), '2027-02-01');
  });
});

describe('the fourth review (2026-12-31)', () => {
  const words = (text: string) => describeRotation(parseRotation(text)) || 'not understood';

  it('two days of the month with a month each are not both days in both months', () => {
    for (const text of [
      'first day in march and last day in october', 'first day of every march and last day of every october', 'the 1 of january and the 15 of july',
      '1st of every january and 15th of every july', 'day 1 of january and day 15 of july', 'march last day, october first day',
    ]) assert.equal(words(text), 'not understood', text);
    for (const [text, shown] of [
      ['1st and 15th of jan and jul', 'every 1 Jan, 15 Jan, 1 Jul, 15 Jul'], ['jan and jul the 15th', 'every 15 Jan, 15 Jul'],
      ['first and last day in march and october', 'every 1 Mar, last day of Mar, 1 Oct, last day of Oct'], ['june 7th', 'every 7 Jun'], ['1st of january', 'every 1 Jan'],
    ]) assert.equal(words(text), shown, text);
  });

  it('the first weekday and the first weekend day are two days, and not understood', () => {
    for (const text of ['first weekday and first weekend day of the month', 'last weekday and last weekend day of january']) assert.equal(words(text), 'not understood', text);
  });

  it('“every monday of the month” is every Monday, as before 1.0.324; which friday “friday of the month” is, nobody knows', () => {
    assert.equal(words('every monday of the month'), 'every Mon');
    for (const text of ['friday of the month', 'monday of the month']) assert.equal(words(text), 'not understood', text);
  });

  it('two dates of the year, the month before the one and behind the other', () => {
    for (const text of ['march 3rd, 5th of october', 'march 3rd and 5th of october']) assert.ok(['every 3 Mar, 5 Oct', 'not understood'].includes(words(text)), `${text}: ${words(text)}`);
  });

  const MON = at(2027, 1, 11, 0, 0), WED = at(2026, 12, 30, 0, 0), HOUR = 3_600_000;
  const next = (history: any[]) => ymd(nextByRotation({ rotation: 'every 2 weeks on monday', nextRepDate: WED, history }, undefined, WED + HOUR)!.date);
  const picked = { date: WED - 2, scheduled: MON, interval: 0, keepsInterval: true, eventType: 'rescheduledInEditor' };

  it('a day picked once: a session added without a new date leaves the rhythm alone', () => {
    const session = { date: WED - 1, scheduled: WED, reviewTimeSeconds: 600, eventType: 'externalRep' };
    assert.equal(next([picked]), '2027-01-11');
    assert.equal(next([picked, session]), '2027-01-11');
    assert.equal(next([{ date: 1, scheduled: 1, interval: 14, skippedFrom: MON }, session]), '2027-01-11', 'after a Skip');
    assert.equal(next([picked, { ...session, interval: 0 }]), '2027-01-04', 'one that did set the date is a new start');
  });

  it('a day picked once in another time zone is that day here', () => {
    for (const hours of [-7, 7, -3.5]) {
      assert.equal(next([{ ...picked, scheduled: MON + hours * HOUR }]), '2027-01-11', `${hours} h`);
      assert.equal(next([{ date: 1, scheduled: 1, interval: 14, skippedFrom: MON + hours * HOUR }]), '2027-01-11', `a Skip, ${hours} h`);
    }
  });
});
