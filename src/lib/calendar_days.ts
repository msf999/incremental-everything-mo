// lib/calendar_days.ts
// FORK-ONLY (2026-12-23, R-046). How far off a next review is, in words — one rule for every place
// that says it: the queue's "Already reviewed" row, the chip under a title, the Rems Table.
//
// A next date is a day, not a moment, so it is counted in calendar days. The row used to measure the
// time left instead, and rounded it: the same item read "9 days" there and "10 days" in the chip from
// noon on, and "15 hours" the evening before it was due.
import dayjs from 'dayjs';

/** Calendar days from today to the day of `ms`: 0 today, 1 tomorrow, negative for days gone by. */
export function calendarDaysUntil(ms: number, now: number = Date.now()): number {
  return dayjs(ms).startOf('day').diff(dayjs(now).startOf('day'), 'day');
}

const lengthText = (days: number): string =>
  days < 60
    ? `${days} days`
    : days < 730
    ? `${Math.round(days / 30.44)} months`
    : `${Math.round((days / 365.25) * 10) / 10} years`;

/** In words: "today" (or overdue), "tomorrow", "in 12 days", "in 3 months", "in 2.5 years". */
export function inDaysText(ms: number, now: number = Date.now()): string {
  const days = calendarDaysUntil(ms, now);
  return days <= 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${lengthText(days)}`;
}

/** The same with days gone by told apart: "yesterday", "12 days ago", "3 months ago". */
export function daysAwayText(ms: number, now: number = Date.now()): string {
  const days = calendarDaysUntil(ms, now);
  return days >= 0 ? inDaysText(ms, now) : days === -1 ? 'yesterday' : `${lengthText(-days)} ago`;
}
