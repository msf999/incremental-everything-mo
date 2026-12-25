/**
 * FORK-ONLY (2026-12-26): what is left when RemNote refuses a write, or gives no daily document: the SDK's call then
 * rejects, it does not answer null. A review stands whole or not at all, is said not to be saved, and keeps its note;
 * the history of a dismissed Rem is never only in memory (scheduler.ts, incremental_rem/index.ts, dismissed/index.ts).
 */
import { ns, pause, quiet, sessionStore } from './sdk_test_fakes';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  allIncrementalRemKey, dismissedHistorySlotCode, dismissedPowerupCode, nextRepDateSlotCode, noticesKey,
  powerupCode, prioritySlotCode, repHistorySlotCode,
} from './consts';
import type { ReviewJob } from './incremental_rem/review_jobs';
const { updateSRSDataForRem } = require('./scheduler') as typeof import('./scheduler');
const { handleNextRepetitionClick, getIncrementalRemFromRem, initIncrementalRem } =
  require('./incremental_rem') as typeof import('./incremental_rem');
const { runReviewJob } = require('./incremental_rem/review_jobs') as typeof import('./incremental_rem/review_jobs');
const { fillIn } = require('./hand_tagged') as typeof import('./hand_tagged');
const { transferToDismissed } = require('./dismissed') as typeof import('./dismissed');
quiet();

const DAY = 86400000;
const dayId = (d: Date) => `day ${new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)}`;
const T0 = dayId(new Date());
const note = 'pending-review-note-item';
const refusal = () => new Error('Plugin Error: refused');

/** One item, due today, with one review and a note typed on it. A call takes `callMs`. */
function itemWorld(refuse: string[] = [], callMs = 0) {
  const { session, storage } = sessionStore();
  session.set(note, 'typed');
  const slots: Record<string, any> = {
    [nextRepDateSlotCode]: [{ i: 'q', _id: T0 }],
    [prioritySlotCode]: ['20'],
    [repHistorySlotCode]: [JSON.stringify([{ date: Date.now() - 9 * DAY, scheduled: Date.now() - 9 * DAY, interval: 9 }])],
  };
  // The frame that saves may go: what it had not sent never happens, what it had sent does.
  let gone = false;
  const never = new Promise<never>(() => {});
  const send = async (fn: () => any) => {
    if (gone) return never;
    await pause(callMs / 2);
    const value = fn();
    await pause(callMs / 2);
    return gone ? never : value;
  };
  const doc = (id: string) => ({ _id: id, text: [id], hasPowerup: async () => false, getPowerupProperty: async () => id.slice(4) });
  let moved = 0;
  const item: any = {
    _id: 'item', parent: null, text: ['item'],
    hasPowerup: async () => true, getSources: async () => [], getTagRems: async () => [], getChildrenRem: async () => [],
    getPowerupPropertyAsRichText: async (_c: string, s: string) => slots[s] ?? [],
    getPowerupProperty: async (_c: string, s: string) => slots[s]?.[0] ?? '',
    setPowerupProperty: (_c: string, s: string, v: any) => send(() => {
      if (refuse.includes(s)) throw refusal();
      slots[s] = v;
    }),
  };
  const plugin: any = ns({
    rem: ns({ findOne: async (id: string) => (id === 'item' ? item : id?.startsWith('day ') ? doc(id) : undefined) }),
    richText: ns({
      toString: async (t: any[]) => t.filter((x) => typeof x === 'string').join(''),
      rem: (r: any) => ({ value: async () => [{ i: 'q', _id: r._id }] }),
    }),
    date: ns({ getDailyDoc: async (d: Date) => doc(dayId(d)) }),
    storage: ns(storage),
    kb: ns({ getCurrentKnowledgeBaseData: async () => ({ _id: 'kb' }) }),
    queue: ns({ inLookbackMode: async () => false, removeCurrentCardFromQueue: async () => void moved++, getCurrentQueueScreenType: async () => 15 }),
    app: ns(), settings: ns(), widget: ns(), powerup: ns(), window: ns(),
  });
  const reviews = () => JSON.parse(slots[repHistorySlotCode][0]).filter((h: any) => !h.eventType || h.eventType === 'rep').length;
  const dateMoved = () => slots[nextRepDateSlotCode][0]._id !== T0;
  return {
    plugin, session, slots, reviews, dateMoved,
    leave: () => void (gone = true),
    next: async () => handleNextRepetitionClick(plugin, (await getIncrementalRemFromRem(plugin, item))!),
    state: () => ({
      reviews: reviews(), dateMoved: dateMoved(), moved,
      note: session.get(note) ?? null, said: (session.get(noticesKey) ?? []).map((n: any) => n.title),
    }),
  };
}

describe('a review', () => {
  it('that is taken is recorded with its date, uses up the note and moves the queue on', async () => {
    const w = itemWorld();
    assert.equal(await w.next(), true);
    assert.deepEqual(w.state(), { reviews: 2, dateMoved: true, moved: 1, note: null, said: [] });
  });

  for (const [what, slot] of [['date', nextRepDateSlotCode], ['history', repHistorySlotCode]]) {
    it(`whose ${what} is refused is not saved at all, and that is said; the item and its note stay`, async () => {
      const w = itemWorld([slot]);
      assert.equal(await w.next(), false);
      assert.deepEqual(w.state(), { reviews: 1, dateMoved: false, moved: 0, note: 'typed', said: ['Not saved'] });
    });
  }

  it('never leaves a date without its review when its frame goes while it saves', async () => {
    const bad: string[] = [];
    for (let at = 5; at < 120; at += 10) {
      const w = itemWorld([], 40);
      void updateSRSDataForRem(w.plugin, 'item', Date.now() + 5 * DAY, [{ date: 1, scheduled: 1 }, { date: 2, scheduled: 2 }] as any);
      await pause(at);
      w.leave();
      await pause(120);
      if (w.dateMoved() && w.reviews() < 2) bad.push(`${at} ms`);
    }
    assert.deepEqual(bad, []);
  });

  it('made by Reschedule keeps its note as well when it is refused', async () => {
    const w = itemWorld([nextRepDateSlotCode]);
    w.session.set(note, null);
    const job: ReviewJob = {
      id: 'j', remId: 'item', confirmedAt: Date.now(), kind: 'reschedule', intervalDays: 5, newPriority: 20,
      context: 'queue', reviewTimeSeconds: 3, note: 'typed',
    };
    await assert.rejects(runReviewJob(w.plugin, job, new Map()));
    assert.equal(w.session.get(note), 'typed');
  });
});

const HISTORY = [1, 2, 3].map((n) => ({ date: n * 1e9, scheduled: n * 1e9 }));
type Dismissed = { daily?: boolean; refuse?: string; tagged?: boolean; raw?: string; incremental?: boolean };

/** A Rem that was dismissed after three reviews. RemNote takes the values of a powerup away with its tag. */
function dismissedWorld(o: Dismissed) {
  const { session, storage } = sessionStore();
  session.set(allIncrementalRemKey, []);
  const tags = new Set<string>([dismissedPowerupCode, ...(o.tagged ? [powerupCode] : [])]);
  const values = new Map<string, any>([
    [`${dismissedPowerupCode}/${dismissedHistorySlotCode}`, [o.raw ?? JSON.stringify(HISTORY)]],
  ]);
  const rem: any = {
    _id: 'r', parent: null, text: ['r'],
    hasPowerup: async (c: string) => tags.has(c),
    addPowerup: async (c: string) => void tags.add(c),
    removePowerup: async (c: string) => {
      tags.delete(c);
      for (const k of [...values.keys()]) if (k.startsWith(c + '/')) values.delete(k);
    },
    getPowerupProperty: async (c: string, s: string) => values.get(`${c}/${s}`)?.[0] ?? '',
    getPowerupPropertyAsRichText: async (c: string, s: string) => values.get(`${c}/${s}`) ?? [],
    setPowerupProperty: async (c: string, s: string, v: any) => {
      if (s === o.refuse) throw refusal();
      tags.add(c);
      values.set(`${c}/${s}`, v);
    },
    getSources: async () => [], getTagRems: async () => [], getChildrenRem: async () => [], getParentRem: async () => undefined,
  };
  const day = { _id: 'day', text: ['d'], hasPowerup: async () => false, getPowerupProperty: async () => '2027-01-01' };
  const plugin: any = ns({
    rem: ns({ findOne: async (id: string) => (id === 'r' ? rem : undefined), findMany: async () => [rem] }),
    storage: ns(storage),
    richText: ns({ toString: async (t: any[]) => t.join(''), rem: () => ({ value: async () => [{ i: 'q', _id: 'day' }] }) }),
    date: ns({ getDailyDoc: async () => (o.daily === false ? undefined : day) }),
    kb: ns({ getCurrentKnowledgeBaseData: async () => ({ _id: 'kb' }) }),
    app: ns(), powerup: ns(), settings: ns(), window: ns(),
  });
  const dates = (key: string): number[] => JSON.parse(values.get(key)?.[0] || '[]').map((h: any) => h.date);
  const kept = () => Math.max(
    ...[`${dismissedPowerupCode}/${dismissedHistorySlotCode}`, `${powerupCode}/${repHistorySlotCode}`]
      .map((key) => dates(key).filter((d) => d <= 3e9).length)
  );
  return { plugin, rem, kept, tags, values, dates, said: () => (session.get(noticesKey) ?? []).length };
}

describe('the history of a Rem that was dismissed', () => {
  it('goes over to the Incremental tag, and the Dismissed one goes', async () => {
    const w = dismissedWorld({});
    await initIncrementalRem(w.plugin, w.rem);
    assert.deepEqual([w.kept(), [...w.tags]], [3, [powerupCode]]);
  });

  for (const [what, o] of [
    ['RemNote gives no daily document', { daily: false }],
    ['the history is refused', { refuse: repHistorySlotCode }],
    ['the date is refused', { refuse: nextRepDateSlotCode }],
  ] as [string, Dismissed][]) {
    it(`stays when ${what}: the Rem is as it was, and that is said`, async () => {
      const w = dismissedWorld(o);
      await assert.rejects(initIncrementalRem(w.plugin, w.rem));
      assert.deepEqual([w.kept(), [...w.tags], w.said()], [3, [dismissedPowerupCode], 1]);
    });

    it(`stays when ${what} for a tag typed or pasted, and the Rem does not count as filled in`, async () => {
      const w = dismissedWorld({ ...o, tagged: true });
      assert.deepEqual([await fillIn(w.plugin, ['r']), w.kept()], [{ filled: 0, failed: 1 }, 3]);
    });
  }

  it('that cannot be read stays where it is', async () => {
    const broken = '[{"date":1000000000,"sched';
    const w = dismissedWorld({ raw: broken });
    await initIncrementalRem(w.plugin, w.rem);
    assert.equal(w.values.get(`${dismissedPowerupCode}/${dismissedHistorySlotCode}`)?.[0], broken);
  });

  it('is there once after a Dismiss that failed half-way and was pressed again', async () => {
    const w = dismissedWorld({ tagged: true });
    await transferToDismissed(w.plugin, w.rem, HISTORY as any);
    assert.deepEqual(w.dates(`${dismissedPowerupCode}/${dismissedHistorySlotCode}`).slice(0, 3), [1e9, 2e9, 3e9]);
    assert.equal(w.dates(`${dismissedPowerupCode}/${dismissedHistorySlotCode}`).length, 4, 'the three and the mark of the dismissal');
  });
});
