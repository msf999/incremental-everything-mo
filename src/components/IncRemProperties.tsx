// components/IncRemProperties.tsx
// FORK-ONLY (2026-11-24, owner request): "The incremental table (inc command) should show the
// properties of each item in a way that makes it easy to change them. It should also make it
// possible to sort and filter items based on Rotation values." — "I just want QoL improvements"
// on top of upstream's table, which upstream may change.
//
// So upstream's IncRemTable and IncRemRow keep their shape and take what is here through a few
// lines marked FORK (2026-11-24):
//
//  - useIncRemProperties: the rows as the table sorts, filters and shows them — each with its
//    Rotation read once, its First Added date (read here: the cache does not hold it), the
//    number of its REVIEWS and the day of the last one (upstream counted every history entry,
//    a priority change or the "made incremental" marker too, and the `inc` view had no last
//    review at all), and an edit made here shown at once, until the cache brings it back;
//  - IncRemFactsLine: the line under each title — 🔁 Rotation and "Added …" are buttons that
//    open their editor under the row; then reviews, time, last review;
//  - IncRemDateBadge: the next date, a button too (upstream's TimeBadge, with a click);
//  - IncRemPropertyEditor: the editor under the row for the Rotation, the next date or First
//    Added (the priority keeps upstream's editor);
//  - RotationFilterSelect / passesRotationFilter / compareRotation: the Rotation filter (with a
//    rotation, without, not understood, a kind of rule, one rule) and sort (often to seldom,
//    then not understood, then none — whichever the order).
//
// Writes: the Rotation and First Added properties directly; the next date through upstream's
// Reschedule job in editor context — a "rescheduledInEditor" history entry, the one Ctrl+J in
// the editor writes, which does not count as a review.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import { BuiltInPowerupCodes, RNPlugin, usePlugin, useTrackerPlugin } from '@remnote/plugin-sdk';
import { failedReviewJobsKey, firstAddedSlotCode, powerupCode, rotationSlotCode, rotationWeekendId } from '../lib/consts';
import { useIESetting } from '../lib/settings';
import { updateIncrementalRemCache } from '../lib/incremental_rem/cache';
import { enqueueReviewJob, newReviewJobId } from '../lib/incremental_rem/review_jobs';
import { getIncrementalRemFromRem, setIncRemPriority } from '../lib/incremental_rem';
import { sayNotSaved } from '../lib/notice';
import { untilAnswered } from '../lib/track';
import { repCountsForScheduling } from '../lib/incremental_rem/types';
import {
  describeRotation,
  nextRotationDate,
  parseRotation,
  rhythmDate,
  ROTATION_GROUP_LABELS,
  ROTATION_HELP,
  rotationGroup,
  RotationGroup,
  rotationPeriodDays,
  RotationRule,
} from '../lib/rotation';
import { formatDuration, getDailyDocReferenceForDate } from '../lib/utils';
import { calendarDaysUntil, daysAwayText } from '../lib/calendar_days';
import type { IncRemWithDetails } from './IncRemTable';

dayjs.extend(relativeTime);

const ERROR_COLOR = 'var(--rn-clr-red, #dc2626)';
const DUE_COLOR = '#ea580c';
/** RemNote never defines --rn-clr-border-primary in a plugin frame on desktop, so a border needs its own. */
const BORDER = 'var(--rn-clr-border-primary, rgba(128, 128, 128, 0.35))';
const SAVE_COLOR = '#8b5cf6'; // upstream's inline priority editor

export type IncRemProperty = 'rotation' | 'next' | 'added';
export interface IncRemPropertyEditing {
  remId: string;
  field: IncRemProperty;
}

/** An edit made here, shown until the cache brings the same value back. */
interface Patch {
  rotation?: string;
  nextRepDate?: number;
}

/** The Rotation text for "no rotation" — what a new Incremental Rem is given (getInitialRotation). */
const NO_ROTATION = 'Default';

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

/** "27 Mar 2026". */
const dateText = (ms: number) => dayjs(ms).format('D MMM YYYY');
/** "Mon 7 Dec", with the year when it is not this one. */
const dayText = (ms: number) => {
  const d = dayjs(ms);
  return d.format(d.year() === dayjs().year() ? 'ddd D MMM' : 'ddd D MMM YYYY');
};
/** For a date input: "2026-12-07". */
const toYmd = (ms: number) => dayjs(ms).format('YYYY-MM-DD');
/** "2026-12-07" (or the Daily Document's Date property) → local midnight; null if not a date. */
function ymdToMs(value: unknown): number | null {
  const m = typeof value === 'string' ? value.match(/(\d{4})\D(\d{1,2})\D(\d{1,2})/) : null;
  if (!m) return null;
  const ms = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
  return Number.isNaN(ms) ? null : ms;
}
const startOfToday = () => dayjs().startOf('day').valueOf();
/** What a date field takes: while a year is typed it hands over 0002, 0020, 0202, and Enter saved 1902. */
const EARLIEST_DAY = new Date(2000, 0, 1).getTime();
const latestDay = () => dayjs().startOf('day').add(100, 'year').valueOf();
/** For the date editors: the day picked, to the day however far off, and in the past too. */
const exactDaysText = (ms: number) => {
  const days = calendarDaysUntil(ms);
  return days === 0 ? 'today' : days === 1 ? 'tomorrow' : days > 0 ? `in ${days} days` : `${-days} days ago`;
};
const sameDay = (a: number, b: number) => dayjs(a).startOf('day').valueOf() === dayjs(b).startOf('day').valueOf();
const normRotation = (text: string | null | undefined) => (text ?? '').trim();

// ---------------------------------------------------------------------------
// Reading First Added
// ---------------------------------------------------------------------------

/** The day a Daily Document stands for, or null. */
async function dailyDocDay(plugin: RNPlugin, docId: string): Promise<number | null> {
  const doc = await plugin.rem.findOne(docId);
  if (!doc) return null;
  const date = await doc.getPowerupProperty<BuiltInPowerupCodes.DailyDocument>(BuiltInPowerupCodes.DailyDocument, 'Date');
  return ymdToMs(date);
}

/**
 * The First Added property of an Incremental Rem as a day; null when it is empty, or names no day. Undefined when
 * RemNote refused a call (2026-12-28): called empty, the row offered to write another day over it.
 */
async function readFirstAdded(
  plugin: RNPlugin,
  remId: string,
  days: Map<string, Promise<number | null>>
): Promise<number | null | undefined> {
  try {
    const rem = await plugin.rem.findOne(remId);
    if (!rem) return null;
    const rich = (await rem.getPowerupPropertyAsRichText(powerupCode, firstAddedSlotCode)) as unknown[] | undefined;
    const ref = rich?.find((el) => !!el && typeof el === 'object' && typeof (el as { _id?: unknown })._id === 'string') as
      | { _id: string }
      | undefined;
    if (!ref) return null;
    // Many Rems share a day (an import, a busy evening): each Daily Document is read once.
    let day = days.get(ref._id);
    if (!day) {
      day = dailyDocDay(plugin, ref._id);
      days.set(ref._id, day);
      day.catch(() => days.delete(ref._id)); // asked again by the next Rem of that day
    }
    return await day;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// The rows
// ---------------------------------------------------------------------------

/**
 * The table's rows with what the fork adds, and the editing state. `rows` keeps upstream's
 * field names so that its sort and filter code needs no change: `lastReviewDate` is the last
 * REVIEW, and `createdAt` is First Added when that is set (upstream's hidden "Created" date
 * otherwise). `firstAdded`, `reviewCount` and `rotationRule` are the fork's own.
 */
export function useIncRemProperties(incRems: IncRemWithDetails[]) {
  const plugin = usePlugin();
  // Which two days a Rotation's "weekends" are (the setting Weekend Days, Deviation 18).
  const weekend = useIESetting(rotationWeekendId);
  const [firstAdded, setFirstAdded] = useState<Record<string, number | null>>({});
  const [patches, setPatches] = useState<Record<string, Patch>>({});
  const [editing, setEditing] = useState<IncRemPropertyEditing | null>(null);
  const requested = useRef(new Set<string>());
  const dailyDocs = useRef(new Map<string, Promise<number | null>>());
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    []
  );

  // (2026-12-28) A next date is handed over as a job and shown at once. When the job fails (RemNote refuses it, or the
  // Rem was dismissed on another device) a notice says so, and its date goes off the row again: it stood there as
  // saved, and the same day could not be picked a second time.
  const lastJob = useRef(new Map<string, string>()); // remId -> the last job handed over
  const failedJobs = useTrackerPlugin(
    (rp) =>
      untilAnswered('the failed jobs', async () =>
        (await rp.storage.getSession<{ id: string; remId: string }[]>(failedReviewJobsKey)) ?? []
      ),
    []
  );
  useEffect(() => {
    const gone = (failedJobs ?? []).filter((job) => lastJob.current.get(job.remId) === job.id);
    if (gone.length === 0) return;
    gone.forEach((job) => lastJob.current.delete(job.remId));
    setPatches((prev) => {
      const next = { ...prev };
      for (const { remId } of gone) {
        if (!next[remId]) continue;
        const { nextRepDate: _notSaved, ...rest } = next[remId];
        if (Object.keys(rest).length > 0) next[remId] = rest;
        else delete next[remId];
      }
      return next;
    });
  }, [failedJobs]);

  // First Added is not in the cache: read it for every Rem new to this table, in one go — the
  // rows sorted by it then move once, when it is all there. Until then a row shows upstream's
  // "Created" date.
  useEffect(() => {
    const missing = incRems.map((r) => r.remId).filter((id) => !requested.current.has(id));
    if (missing.length === 0) return;
    missing.forEach((id) => requested.current.add(id));
    void (async () => {
      let toRead = missing;
      // What RemNote refused is asked again, a few times. Until it answers the row says that it does not know.
      for (let round = 0; toRead.length > 0 && round < 5; round++) {
        if (round > 0) await new Promise((resolve) => setTimeout(resolve, 1000 * round));
        const found: Record<string, number | null> = {};
        const unread: string[] = [];
        for (let i = 0; i < toRead.length; i += 100) {
          const chunk = toRead.slice(i, i + 100);
          const values = await Promise.all(chunk.map((id) => readFirstAdded(plugin, id, dailyDocs.current)));
          chunk.forEach((id, k) => {
            const value = values[k];
            if (value === undefined) unread.push(id);
            else found[id] = value;
          });
          if (!mounted.current) return;
        }
        setFirstAdded((prev) => ({ ...found, ...prev }));
        toRead = unread;
      }
      toRead.forEach((id) => requested.current.delete(id)); // the next list asks for them once more
    })();
  }, [incRems, plugin]);

  // An edit stays on screen until the cache holds it too.
  useEffect(() => {
    setPatches((prev) => {
      const ids = Object.keys(prev);
      if (ids.length === 0) return prev;
      const next = { ...prev };
      let changed = false;
      for (const r of incRems) {
        const p = next[r.remId];
        if (!p) continue;
        const rotationHeld = p.rotation === undefined || normRotation(p.rotation) === normRotation(r.rotation);
        const dateHeld = p.nextRepDate === undefined || sameDay(p.nextRepDate, r.nextRepDate);
        if (rotationHeld && dateHeld) {
          delete next[r.remId];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [incRems]);

  const rows = useMemo(
    () =>
      incRems.map((r) => {
        const p = patches[r.remId];
        const rotation = p?.rotation ?? r.rotation;
        let reviewCount = 0;
        let lastReviewDate: number | undefined;
        for (const h of r.history || []) {
          if (!repCountsForScheduling(h.eventType)) continue;
          reviewCount++;
          if (typeof h.date === 'number' && (lastReviewDate === undefined || h.date > lastReviewDate)) {
            lastReviewDate = h.date;
          }
        }
        const added = firstAdded[r.remId] ?? undefined;
        return {
          ...r,
          rotation,
          nextRepDate: p?.nextRepDate ?? r.nextRepDate,
          rotationRule: parseRotation(rotation, { weekend }),
          reviewCount,
          lastReviewDate,
          firstAdded: added,
          firstAddedUnread: firstAdded[r.remId] === undefined,
          createdAt: added ?? r.createdAt,
        } as IncRemWithDetails;
      }),
    [incRems, patches, firstAdded, weekend]
  );

  const setPatch = (remId: string, patch: Patch | null) =>
    setPatches((prev) => {
      const next = { ...prev };
      if (patch) next[remId] = { ...next[remId], ...patch };
      else delete next[remId];
      return next;
    });

  const toggle = useCallback(
    (remId: string, field: IncRemProperty) =>
      setEditing((cur) => (cur && cur.remId === remId && cur.field === field ? null : { remId, field })),
    []
  );
  const close = useCallback(() => setEditing(null), []);
  /** (2026-12-28) After a save: closes the editor that saved, not another one opened meanwhile, with what was typed there. */
  const closeOwn = useCallback(
    (remId: string, field: IncRemProperty) =>
      setEditing((cur) => (cur && cur.remId === remId && cur.field === field ? null : cur)),
    []
  );

  /**
   * Writes the Rotation property. No rotation (an empty text, "none", …) is written as
   * "Default", the text a new Incremental Rem gets (getInitialRotation).
   */
  const saveRotation = async (remId: string, text: string): Promise<boolean> => {
    const value = parseRotation(text).kind === 'none' ? NO_ROTATION : text.trim();
    const before = patches[remId];
    setPatch(remId, { rotation: value });
    try {
      const rem = await plugin.rem.findOne(remId);
      if (!rem || !(await rem.hasPowerup(powerupCode))) throw new Error('not an Incremental Rem');
      await rem.setPowerupProperty(powerupCode, rotationSlotCode, [value]);
      // (2026-12-28) It is saved. That the plugin's list could not be written is mended by the next pass over it.
      await updateIncrementalRemCache(plugin, { remId, rotation: value }).catch((error) =>
        console.warn('[IncRemTable] the Rotation is saved; the list could not be written', remId, error)
      );
      return true;
    } catch (error) {
      console.error('[IncRemTable] the Rotation could not be saved', remId, error);
      setPatch(remId, null);
      if (before) setPatch(remId, before);
      await sayNotSaved(plugin, 'The Rotation could not be saved.', error); // (2026-12-30) a toast may not come
      return false;
    }
  };

  /**
   * Moves the next review to `day` (today or later), as Reschedule in the editor does, but as a one-off (2026-12-28):
   * the intervals go on from the one the item was on, as after a day picked in the queue. An item on 60 days that was
   * pulled forward to be read today used to come back two days later.
   */
  const saveNextDate = async (remId: string, day: number): Promise<boolean> => {
    const intervalDays = calendarDaysUntil(day);
    if (intervalDays < 0) {
      await plugin.app.toast('Pick today or a later day.');
      return false;
    }
    const before = patches[remId];
    setPatch(remId, { nextRepDate: dayjs(day).startOf('day').valueOf() });
    try {
      // Upstream's Reschedule job (the tracker writes it): a "rescheduledInEditor" entry, the
      // date, the cache. No priority is sent: the row may hold an old one, and that was written.
      const id = newReviewJobId(remId);
      lastJob.current.set(remId, id);
      await enqueueReviewJob(plugin, {
        id,
        kind: 'reschedule',
        remId,
        intervalDays,
        keepsInterval: true,
        context: 'editor',
        reviewTimeSeconds: null,
        confirmedAt: Date.now(),
      });
      return true;
    } catch (error) {
      console.error('[IncRemTable] the next date could not be queued', remId, error);
      setPatch(remId, null);
      if (before) setPatch(remId, before);
      await sayNotSaved(plugin, 'The next date could not be saved.', error);
      return false;
    }
  };

  /** Writes the First Added property (a Daily Document reference, as when the Rem was added). */
  const saveFirstAdded = async (remId: string, day: number): Promise<boolean> => {
    try {
      const rem = await plugin.rem.findOne(remId);
      if (!rem || !(await rem.hasPowerup(powerupCode))) throw new Error('not an Incremental Rem');
      const ref = await getDailyDocReferenceForDate(plugin, new Date(day));
      if (!ref) throw new Error('no Daily Document for that day');
      await rem.setPowerupProperty(powerupCode, firstAddedSlotCode, ref);
      setFirstAdded((prev) => ({ ...prev, [remId]: dayjs(day).startOf('day').valueOf() }));
      return true;
    } catch (error) {
      console.error('[IncRemTable] First Added could not be saved', remId, error);
      await sayNotSaved(plugin, 'First Added could not be saved.', error);
      return false;
    }
  };

  return { rows, weekend, editing, toggle, close, closeOwn, saveRotation, saveNextDate, saveFirstAdded };
}

/**
 * (2026-12-28) A priority changed on a row, for both tables. False when it was not saved, and that has been said.
 * Upstream's own handlers said nothing: the number typed came up on the row at the next load, over an unchanged Rem;
 * and on a Rem dismissed on another device the write put the Incremental tag back, without its history or a date.
 * `pending` keeps the number on the row until the plugin's list has it.
 */
export async function savePriorityFromTable(
  plugin: RNPlugin,
  remId: string,
  priority: number,
  pending: Record<string, number>
): Promise<boolean> {
  try {
    const rem = await plugin.rem.findOne(remId);
    if (!rem || !(await rem.hasPowerup(powerupCode))) {
      await sayNotSaved(plugin, 'This Rem is not incremental any more, so its priority was left as it is.');
      return false;
    }
    pending[remId] = priority;
    await setIncRemPriority(plugin, rem, priority, { event: 'editor' });
    await getIncrementalRemFromRem(plugin, rem)
      .then((fresh) => (fresh ? updateIncrementalRemCache(plugin, fresh) : undefined))
      .catch((error) => console.warn('[IncRemTable] the priority is saved; the list could not be written', remId, error));
    return true;
  } catch (error) {
    delete pending[remId];
    await sayNotSaved(plugin, 'The new priority could not be saved. Please try again.', error);
    return false;
  }
}

export type IncRemProperties = ReturnType<typeof useIncRemProperties>;

// ---------------------------------------------------------------------------
// Rotation: filter and sort
// ---------------------------------------------------------------------------

/**
 * `all`; `any` (with a rotation), `none`, `invalid`; `group:<kind>`; `rule:<the rule in words>`.
 * A rule in words, so that "5", "5 days" and "five days" are one choice.
 */
export type RotationFilter = string;

const ruleKey = (rule: RotationRule, weekend: string | undefined) => describeRotation(rule, { weekend });

export function passesRotationFilter(row: IncRemWithDetails, filter: RotationFilter, weekend: string | undefined): boolean {
  if (!filter || filter === 'all') return true;
  const rule = row.rotationRule ?? parseRotation(row.rotation, { weekend });
  if (filter === 'none') return rule.kind === 'none';
  if (filter === 'invalid') return rule.kind === 'invalid';
  if (rule.kind === 'none' || rule.kind === 'invalid') return false;
  if (filter === 'any') return true;
  if (filter.startsWith('group:')) return rotationGroup(rule) === filter.slice(6);
  if (filter.startsWith('rule:')) return ruleKey(rule, weekend) === filter.slice(5);
  return true;
}

/**
 * Often to seldom ("weekdays" before "every 2 weeks on Mon" before "3 march") — or the reverse —
 * then the texts not understood, then no rotation: those two stay last whichever the order, as
 * empty cells do in a spreadsheet. Ties go by text, then priority.
 */
export function compareRotation(a: IncRemWithDetails, b: IncRemWithDetails, order: 'asc' | 'desc'): number {
  const ra = a.rotationRule ?? parseRotation(a.rotation);
  const rb = b.rotationRule ?? parseRotation(b.rotation);
  const rank = (r: RotationRule) => (r.kind === 'none' ? 2 : r.kind === 'invalid' ? 1 : 0);
  if (rank(ra) !== rank(rb)) return rank(ra) - rank(rb);
  if (rank(ra) === 0) {
    const d = (rotationPeriodDays(ra) ?? 0) - (rotationPeriodDays(rb) ?? 0);
    if (d !== 0) return order === 'asc' ? d : -d;
  }
  return normRotation(a.rotation).localeCompare(normRotation(b.rotation)) || a.priority - b.priority;
}

const selectStyle: React.CSSProperties = {
  backgroundColor: 'var(--rn-clr-background-primary)',
  color: 'var(--rn-clr-content-primary)',
  border: 'none',
  maxWidth: '170px',
};

/** The Rotation filter: with or without one, not understood, a kind of rule, or one rule — each with its count. */
export function RotationFilterSelect(props: {
  rows: IncRemWithDetails[];
  value: RotationFilter;
  weekend: string | undefined;
  onChange: (value: RotationFilter) => void;
}) {
  const { rows, value, weekend, onChange } = props;
  const options = useMemo(() => {
    let any = 0;
    let none = 0;
    let invalid = 0;
    const groups = new Map<RotationGroup, number>();
    const rules = new Map<string, { count: number; period: number }>();
    for (const row of rows) {
      const rule = row.rotationRule ?? parseRotation(row.rotation, { weekend });
      if (rule.kind === 'none') none++;
      else if (rule.kind === 'invalid') invalid++;
      else {
        any++;
        const group = rotationGroup(rule);
        if (group) groups.set(group, (groups.get(group) ?? 0) + 1);
        const key = ruleKey(rule, weekend);
        const entry = rules.get(key);
        if (entry) entry.count++;
        else rules.set(key, { count: 1, period: rotationPeriodDays(rule) ?? 0 });
      }
    }
    const ruleList = Array.from(rules.entries()).sort((a, b) => a[1].period - b[1].period || a[0].localeCompare(b[0]));
    return { any, none, invalid, groups, ruleList };
  }, [rows, weekend]);

  // A choice that no row has any more (its last item was changed) stays listed, with 0: the
  // select must keep showing what the list is filtered by.
  const listed =
    ['all', 'any', 'none', 'invalid'].includes(value) ||
    (value.startsWith('group:') && options.groups.has(value.slice(6) as RotationGroup)) ||
    (value.startsWith('rule:') && options.ruleList.some(([key]) => key === value.slice(5)));

  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="px-2 py-1 text-xs rounded"
      style={selectStyle}
      title="Filter by Rotation"
    >
      <option value="all">All rotations</option>
      <option value="any">With a rotation ({options.any})</option>
      <option value="none">No rotation ({options.none})</option>
      <option value="invalid">Not understood ({options.invalid})</option>
      {options.groups.size > 0 && (
        <optgroup label="Kind">
          {(Object.keys(ROTATION_GROUP_LABELS) as RotationGroup[])
            .filter((g) => options.groups.has(g))
            .map((g) => (
              <option key={g} value={`group:${g}`}>
                {ROTATION_GROUP_LABELS[g]} ({options.groups.get(g)})
              </option>
            ))}
        </optgroup>
      )}
      {options.ruleList.length > 0 && (
        <optgroup label="Rotation">
          {options.ruleList.map(([key, { count }]) => (
            <option key={key} value={`rule:${key}`}>
              {key} ({count})
            </option>
          ))}
        </optgroup>
      )}
      {!listed && (
        <option value={value}>
          {value.startsWith('group:') ? ROTATION_GROUP_LABELS[value.slice(6) as RotationGroup] ?? value : value.slice(5)} (0)
        </option>
      )}
    </select>
  );
}

// ---------------------------------------------------------------------------
// The row: facts line, date badge, editor
// ---------------------------------------------------------------------------

const Dot = () => <span style={{ opacity: 0.5 }}>·</span>;

function factButtonStyle(active: boolean, color?: string): React.CSSProperties {
  return {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 3,
    padding: '0 5px',
    borderRadius: 4,
    border: `1px solid ${active ? 'var(--rn-clr-content-tertiary)' : BORDER}`,
    backgroundColor: active ? 'var(--rn-clr-background-tertiary)' : 'transparent',
    color: color ?? 'inherit',
    cursor: 'pointer',
    font: 'inherit',
    lineHeight: '16px',
    whiteSpace: 'nowrap',
    maxWidth: '100%',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  };
}

function FactButton(props: {
  active: boolean;
  color?: string;
  title: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation(); // the row itself opens the Rem
        props.onClick();
      }}
      onMouseEnter={(e) => {
        if (!props.active) e.currentTarget.style.backgroundColor = 'var(--rn-clr-background-tertiary)';
      }}
      onMouseLeave={(e) => {
        if (!props.active) e.currentTarget.style.backgroundColor = 'transparent';
      }}
      title={props.title}
      style={factButtonStyle(props.active, props.color)}
    >
      {props.children}
    </button>
  );
}

/** The Rotation as quoted in the row; the whole of it is in the tooltip and the editor. */
const MAX_QUOTED = 40;
const shortened = (text: string) => (text.length > MAX_QUOTED ? `${text.slice(0, MAX_QUOTED - 1).trimEnd()}…` : text);

/** The line under a row's title: Rotation and First Added (buttons), reviews, time, last review. */
export function IncRemFactsLine(props: {
  row: IncRemWithDetails;
  weekend: string | undefined;
  editing: IncRemProperty | null;
  onEdit: (field: IncRemProperty) => void;
}) {
  const { row, weekend, editing, onEdit } = props;
  const rule = row.rotationRule ?? parseRotation(row.rotation, { weekend });
  const words = describeRotation(rule, { weekend });
  const back = nextRotationDate(rule, Date.now(), rhythmDate(row.nextRepDate, row.history));

  let rotationFace: React.ReactNode;
  let rotationTitle: string;
  let rotationColor: string | undefined;
  if (rule.kind === 'invalid') {
    rotationFace = <>⚠ “{shortened(rule.text)}” not understood</>;
    rotationTitle = `${ROTATION_HELP} (written: “${rule.text}”) Until it is fixed, the normal schedule is used. Click to change it.`;
    rotationColor = ERROR_COLOR;
  } else if (rule.kind === 'none') {
    rotationFace = <span style={{ opacity: 0.6 }}>🔁 none</span>;
    rotationTitle = 'No Rotation: the normal schedule decides the next date. Click to set one.';
  } else {
    rotationFace = <>🔁 {shortened(words)}</>;
    rotationTitle =
      `Rotation “${row.rotation}” — every review schedules the next one by this rule` +
      (back ? `; reviewed today, this Rem would come back on ${dayText(back.date)}` : '') +
      '. Click to change it.';
  }

  const added = row.firstAdded ?? row.createdAt;
  const reviews = row.reviewCount ?? 0;
  const time = row.totalTimeSpent ?? 0;

  return (
    <div
      className="text-xs mt-0.5 flex items-center flex-wrap"
      style={{ color: 'var(--rn-clr-content-tertiary)', columnGap: 6, rowGap: 2 }}
    >
      <FactButton active={editing === 'rotation'} color={rotationColor} title={rotationTitle} onClick={() => onEdit('rotation')}>
        {rotationFace}
      </FactButton>
      <FactButton
        active={editing === 'added'}
        title={
          row.firstAddedUnread
            ? 'First Added has not been read yet.'
            : added
            ? `First Added: ${dayText(added)}${row.firstAdded === undefined ? ' (the date it was made incremental: First Added is empty)' : ''}. Click to change it.`
            : 'First Added is empty. Click to set it.'
        }
        onClick={() => onEdit('added')}
      >
        {added ? `Added ${dateText(added)}` : <span style={{ opacity: 0.6 }}>Added ?</span>}
      </FactButton>
      {reviews > 0 && (
        <>
          <Dot />
          <span title="Reviews recorded for this Rem (rescheduling in the editor and priority changes are not reviews)">
            {reviews} review{reviews !== 1 ? 's' : ''}
          </span>
        </>
      )}
      {time > 0 && (
        <>
          <Dot />
          <span style={{ color: '#10b981' }} title="Total time spent">
            ⏱️ {formatDuration(time)}
          </span>
        </>
      )}
      {row.lastReviewDate !== undefined && (
        <>
          <Dot />
          <span title={`Last reviewed ${dayText(row.lastReviewDate)}`}>last reviewed {dayjs(row.lastReviewDate).fromNow()}</span>
        </>
      )}
    </div>
  );
}

/** The next date, as upstream's TimeBadge shows it — and a button that opens its editor. */
export function IncRemDateBadge(props: { nextRepDate: number; active: boolean; onClick: () => void }) {
  const { nextRepDate, active, onClick } = props;
  const isDue = nextRepDate <= Date.now();
  // Calendar days, as in the chip and the queue (lib/calendar_days.ts, R-046). Upstream's wording said
  // "9 hours ago" of an item due today, and rounded a day up from noon on.
  const text = daysAwayText(nextRepDate);
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      onMouseEnter={(e) => {
        if (!active) e.currentTarget.style.backgroundColor = 'var(--rn-clr-background-tertiary)';
      }}
      onMouseLeave={(e) => {
        if (!active) e.currentTarget.style.backgroundColor = 'transparent';
      }}
      className="text-sm shrink-0 text-right"
      style={{
        color: isDue ? DUE_COLOR : 'var(--rn-clr-content-tertiary)',
        width: '100px',
        whiteSpace: 'nowrap',
        padding: '2px 4px',
        borderRadius: 4,
        border: `1px solid ${active ? 'var(--rn-clr-content-tertiary)' : 'transparent'}`,
        backgroundColor: active ? 'var(--rn-clr-background-tertiary)' : 'transparent',
        cursor: 'pointer',
        font: 'inherit',
      }}
      title={`${isDue ? 'Due since' : 'Next review'}: ${dayText(nextRepDate)}. Click to change it.`}
    >
      {text}
    </button>
  );
}

const inputStyle: React.CSSProperties = {
  border: `1px solid ${BORDER}`,
  backgroundColor: 'var(--rn-clr-background-secondary)',
  color: 'var(--rn-clr-content-primary)',
  borderRadius: 4,
  padding: '2px 6px',
  fontSize: 12,
  outline: 'none',
  colorScheme: 'light dark',
};

function EditorButton(props: { onClick: () => void; disabled?: boolean; primary?: boolean; title?: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      disabled={props.disabled}
      title={props.title}
      className="px-2 py-1 text-xs rounded"
      style={{
        backgroundColor: props.primary ? SAVE_COLOR : 'transparent',
        color: props.primary ? 'white' : 'var(--rn-clr-content-secondary)',
        border: props.primary ? 'none' : `1px solid ${BORDER}`,
        opacity: props.disabled ? 0.45 : 1,
        cursor: props.disabled ? 'not-allowed' : 'pointer',
        whiteSpace: 'nowrap',
      }}
    >
      {props.children}
    </button>
  );
}

function EditorLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="text-xs" style={{ color: 'var(--rn-clr-content-secondary)', whiteSpace: 'nowrap' }}>
      {children}
    </span>
  );
}

/** Enter saves, Escape closes — and neither reaches the row or RemNote. */
const editorKeys = (save: () => void, cancel: () => void) => (e: React.KeyboardEvent) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    e.stopPropagation();
    save();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    cancel();
  }
};

function RotationEditor(props: {
  row: IncRemWithDetails;
  weekend: string | undefined;
  onSave: (text: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const { row, weekend, onSave, onClose } = props;
  // No rotation ("Default", as a new Incremental Rem gets it) starts the field empty.
  const hasRotation = parseRotation(row.rotation, { weekend }).kind !== 'none';
  const [text, setText] = useState(hasRotation ? row.rotation ?? '' : '');
  const [busy, setBusy] = useState(false);
  const rule = parseRotation(text, { weekend });
  const invalid = rule.kind === 'invalid';
  const sameAsNow = (value: string) =>
    normRotation(value) === normRotation(row.rotation) || (!hasRotation && parseRotation(value).kind === 'none');
  const unchanged = sameAsNow(text);
  const back = nextRotationDate(rule, Date.now(), rhythmDate(row.nextRepDate, row.history));
  const save = async (value: string) => {
    if (busy || parseRotation(value, { weekend }).kind === 'invalid') return;
    if (sameAsNow(value)) return onClose();
    setBusy(true);
    const ok = await onSave(value);
    setBusy(false);
    if (ok) onClose();
  };

  let status: React.ReactNode;
  if (rule.kind === 'none') status = 'No rotation: the normal schedule decides the next date.';
  else if (invalid) status = <span style={{ color: ERROR_COLOR }}>Not understood — hover for examples.</span>;
  else
    status = (
      <>
        <strong style={{ fontWeight: 600 }}>{describeRotation(rule, { weekend })}</strong>
        {back ? ` — reviewed today, back on ${dayText(back.date)}` : ''}
      </>
    );

  return (
    <>
      <EditorLabel>🔁 Rotation</EditorLabel>
      <input
        type="text"
        value={text}
        autoFocus
        placeholder="e.g. 2 weeks · mon, wed, fri · weekdays · 1st and 15th · 3 march"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={editorKeys(() => void save(text), onClose)}
        style={{ ...inputStyle, flex: '1 1 220px', minWidth: 160, borderColor: invalid ? ERROR_COLOR : undefined }}
        title={ROTATION_HELP}
      />
      <span
        className="text-xs"
        style={{ color: 'var(--rn-clr-content-tertiary)', flex: '1 1 200px', minWidth: 0 }}
        title={invalid ? ROTATION_HELP : undefined}
      >
        {status}
      </span>
      <EditorButton
        primary
        disabled={busy || invalid || unchanged}
        onClick={() => void save(text)}
        title="Save the Rotation (Enter). It applies from the next review."
      >
        Save
      </EditorButton>
      {hasRotation && (
        <EditorButton
          disabled={busy}
          onClick={() => void save('')}
          title="Remove the Rotation (it becomes “Default”): the normal schedule decides again."
        >
          Clear
        </EditorButton>
      )}
    </>
  );
}

function DateEditor(props: {
  label: string;
  /** What the property holds now (undefined: empty) — Save is offered for any other day. */
  current: number | undefined;
  /** The day the input starts on. */
  initial: number | undefined;
  /** What the property holds is not known (yet): nothing is written over it. */
  unread?: boolean;
  min: number;
  max: number;
  saveTitle: string;
  describe: (day: number) => string;
  onSave: (day: number) => Promise<boolean>;
  onClose: () => void;
}) {
  const { label, current, initial, unread, min, max, saveTitle, describe, onSave, onClose } = props;
  const [value, setValue] = useState(initial !== undefined ? toYmd(initial) : '');
  const [busy, setBusy] = useState(false);
  const day = ymdToMs(value);
  const outOfRange = day !== null && (day < min || day > max);
  const unchanged = day !== null && current !== undefined && sameDay(day, current);
  const save = async () => {
    if (busy || unread || day === null || outOfRange) return;
    if (unchanged) return onClose();
    setBusy(true);
    const ok = await onSave(day);
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <>
      <EditorLabel>{label}</EditorLabel>
      <input
        type="date"
        value={value}
        autoFocus
        min={toYmd(min)}
        max={toYmd(max)}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={editorKeys(() => void save(), onClose)}
        style={inputStyle}
      />
      <span className="text-xs" style={{ color: outOfRange ? ERROR_COLOR : 'var(--rn-clr-content-tertiary)', flex: '1 1 auto' }}>
        {unread ? 'Not read yet — a moment' : day === null ? '' : outOfRange ? 'Out of range' : describe(day)}
      </span>
      <EditorButton primary disabled={busy || unread || day === null || outOfRange || unchanged} onClick={() => void save()} title={saveTitle}>
        Save
      </EditorButton>
    </>
  );
}

/** The editor under a row for one of its properties (the priority keeps upstream's own). */
export function IncRemPropertyEditor(props: { row: IncRemWithDetails; field: IncRemProperty; p: IncRemProperties }) {
  const { row, field, p } = props;
  const today = startOfToday();
  const close = () => p.closeOwn(row.remId, field);
  let body: React.ReactNode;
  if (field === 'rotation') {
    body = <RotationEditor row={row} weekend={p.weekend} onSave={(text) => p.saveRotation(row.remId, text)} onClose={close} />;
  } else if (field === 'next') {
    body = (
      <DateEditor
        label="📅 Next review"
        current={row.nextRepDate}
        initial={row.nextRepDate >= today ? row.nextRepDate : today}
        min={today}
        max={latestDay()}
        saveTitle="Move the next review to this day (Enter), once: the intervals go on as before. Recorded as a reschedule, not as a review."
        describe={(day) => `${dayText(day)} — ${exactDaysText(day)}`}
        onSave={(day) => p.saveNextDate(row.remId, day)}
        onClose={close}
      />
    );
  } else {
    body = (
      <DateEditor
        key={row.firstAddedUnread ? 'unread' : 'read'} // the day comes up in the field once it is known
        label="➕ First Added"
        current={row.firstAdded}
        initial={row.firstAdded ?? (row.firstAddedUnread ? undefined : row.createdAt)}
        unread={row.firstAddedUnread}
        min={EARLIEST_DAY}
        max={today}
        saveTitle="Save First Added (Enter)."
        describe={(day) => `${dayText(day)} — ${exactDaysText(day)}`}
        onSave={(day) => p.saveFirstAdded(row.remId, day)}
        onClose={close}
      />
    );
  }
  return (
    <div className="px-4 pb-2 pt-1" style={{ backgroundColor: 'var(--rn-clr-background-secondary)' }} onClick={(e) => e.stopPropagation()}>
      <div
        className="flex items-center flex-wrap gap-2 p-2 rounded"
        style={{ backgroundColor: 'var(--rn-clr-background-primary)', border: `1px solid ${BORDER}` }}
      >
        {body}
        <button
          type="button"
          onClick={p.close}
          title="Close (Escape)"
          className="px-1 text-xs"
          style={{ color: 'var(--rn-clr-content-tertiary)', background: 'none', border: 'none', cursor: 'pointer' }}
        >
          ✕
        </button>
      </div>
    </div>
  );
}
