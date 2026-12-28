/**
 * The day count behind "due in N days" (calendar_days.ts). Fork-only; run with upstream's tests.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, calendarDaysUntil, daysAwayText, inDaysText } from './calendar_days';

const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();

describe('days until a next review', () => {
  it('says the same at any hour of the day', () => {
    const due = at(2027, 1, 2);
    for (const [h, min] of [[0, 0], [8, 50], [11, 59], [12, 1], [17, 0], [23, 59]]) {
      assert.equal(inDaysText(due, at(2026, 12, 23, h, min)), 'in 10 days', `${h}:${min}`);
    }
  });

  it('names today and tomorrow', () => {
    const now = at(2026, 12, 23, 22, 30);
    assert.equal(inDaysText(at(2026, 12, 23), now), 'today');
    assert.equal(inDaysText(at(2026, 12, 20), now), 'today'); // overdue: due today, not "in -3 days"
    assert.equal(inDaysText(at(2026, 12, 24), now), 'tomorrow');
    assert.equal(calendarDaysUntil(at(2026, 12, 20), now), -3);
  });

  it('counts days across every change of the clocks in a year', () => {
    // Whatever zone the tests run in: from each day of a year, the date 1, 7 and 30 days on.
    for (let i = 0; i < 366; i++) {
      for (const n of [1, 7, 30]) {
        const now = new Date(2026, 6, 1 + i, 0, 30).getTime();
        const due = new Date(2026, 6, 1 + i + n).getTime();
        assert.equal(calendarDaysUntil(due, now), n);
        assert.equal(calendarDaysUntil(due, new Date(2026, 6, 1 + i, 23, 30).getTime()), n);
      }
    }
  });

  it('tells days gone by apart where asked', () => {
    for (const h of [0, 9, 14, 23]) {
      const now = at(2026, 12, 23, h);
      assert.equal(daysAwayText(at(2026, 12, 23), now), 'today'); // was "9 hours ago" in the Rems Table
      assert.equal(daysAwayText(at(2026, 12, 22), now), 'yesterday'); // was "2 days ago" from noon on
      assert.equal(daysAwayText(at(2026, 12, 8), now), '15 days ago');
      assert.equal(daysAwayText(at(2026, 9, 23), now), '3 months ago');
      assert.equal(daysAwayText(at(2026, 12, 24), now), 'tomorrow');
      assert.equal(daysAwayText(at(2027, 1, 2), now), 'in 10 days');
    }
  });

  it('goes over to months and years', () => {
    const now = at(2026, 1, 1, 9);
    assert.equal(inDaysText(at(2026, 3, 1), now), 'in 59 days');
    assert.equal(inDaysText(at(2026, 4, 1), now), 'in 3 months');
    assert.equal(inDaysText(at(2028, 7, 1), now), 'in 2.5 years');
  });
});

describe('a date some days on', () => {
  it('is that many calendar days away at any hour, also where the clocks change in between', () => {
    const zone = process.env.TZ;
    try {
      // In Cairo and Santiago the clocks change at midnight, and one day a year has 23 hours from midnight on (2026-12-28).
      for (const tz of ['Australia/Sydney', 'Europe/Berlin', 'Asia/Muscat', 'Africa/Cairo', 'America/Santiago']) {
        process.env.TZ = tz;
        for (let i = 0; i < 366; i++) {
          for (const [h, min] of [[0, 30], [12, 0], [23, 30]]) {
            const now = new Date(2026, 6, 1 + i, h, min).getTime();
            for (const n of [0, 1, 10, 45]) assert.equal(calendarDaysUntil(addDays(now, n), now), n, `${tz}, ${new Date(now)}`);
          }
        }
      }
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });

  it('counts part of a day in hours', () => {
    assert.equal(addDays(0, 0.5), 43_200_000);
  });
});
