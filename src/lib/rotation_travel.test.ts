/** FORK-ONLY (2026-12-31, the fourth review's J15): a day picked once in Sydney, and the review after it in Muscat (rotation.ts). */
process.env.TZ = 'Asia/Muscat';
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { nextByRotation, rhythmDate } from './rotation';

it('keeps the rhythm of the Rotation: Monday the 16th, not the 9th', () => {
  // Due Monday 16 November; moved in Sydney on the 3rd to Wednesday the 4th. `scheduled` is midnight in Sydney.
  const midnight = Date.parse('2026-11-16T00:00:00+11:00');
  const muscat = (d: number, h = 0) => new Date(2026, 10, d, h).getTime();
  const day = (ms: number) => new Date(ms).toDateString();
  const item = { rotation: 'every 2 weeks on monday', nextRepDate: muscat(4), history: [
    { date: midnight - 14 * 864e5, scheduled: midnight - 14 * 864e5, interval: 14 },
    { date: Date.parse('2026-11-03T10:00:00+11:00'), scheduled: midnight, interval: 1, keepsInterval: true, eventType: 'rescheduledInEditor' },
  ] };
  assert.equal(day(rhythmDate(item.nextRepDate, item.history)), 'Mon Nov 16 2026');
  assert.equal(day(nextByRotation(item, undefined, muscat(4, 10))!.date), 'Mon Nov 16 2026');
});
