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
function itemWorld(refuse: string[] = [], callMs = 0, hooks: { read?: (how: 'text' | 'rich', slot: string) => unknown } = {}) {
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
    // What `hooks.read` answers in their place: '' for nothing; or it throws.
    getPowerupPropertyAsRichText: async (_c: string, s: string) => hooks.read?.('rich', s) ?? slots[s] ?? [],
    getPowerupProperty: async (_c: string, s: string) => hooks.read?.('text', s) ?? slots[s]?.[0] ?? '',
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

  it('whose history is refused leaves a next date that was empty empty (2026-12-30)', async () => {
    const w = itemWorld([repHistorySlotCode]);
    w.slots[nextRepDateSlotCode] = [];
    assert.equal(await updateSRSDataForRem(w.plugin, 'item', Date.now() + 5 * DAY, [{ date: 1, scheduled: 1 }] as any), null);
    assert.deepEqual([w.slots[nextRepDateSlotCode], w.reviews()], [[], 1]);
  });

  it('keeps its note, whichever reading of the settings is refused (2026-12-30)', async () => {
    const refusingThe = async (n: number) => {
      const w = itemWorld();
      const read = w.plugin.storage.getSynced;
      let count = 0;
      w.plugin.storage.getSynced = async (k: string) => { if (++count === n) throw refusal(); return read(k); };
      await w.next();
      return { count, ...w.state() };
    };
    const { count: readings } = await refusingThe(0);
    assert.ok(readings > 1, `${readings}`);
    for (let n = 1; n <= readings; n++) {
      const { reviews, note, said } = await refusingThe(n);
      assert.ok(reviews === 2 ? note === null : note === 'typed' && said.length === 1, `the ${n}th of ${readings}: ${JSON.stringify({ reviews, note, said })}`);
    }
  });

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

/** The `n`-th to `m`-th of the calls that read this slot. */
const calls = (how: 'text' | 'rich', slot: string, n: number, m: number, what: () => unknown) => {
  let count = 0;
  return { read: (h: 'text' | 'rich', s: string) => (h === how && s === slot && ++count >= n && count <= m ? what() : undefined) };
};
const refuseIt = () => { throw refusal(); };

describe('a review, when what stands on the Rem cannot be read (2026-12-28)', () => {
  it('leaves a Rem without a history as it was when its date is refused', async () => {
    const w = itemWorld([nextRepDateSlotCode]);
    w.slots[repHistorySlotCode] = [''];
    assert.equal(await w.next(), false);
    assert.deepEqual([w.slots[repHistorySlotCode], w.dateMoved()], [[], false]);
  });

  for (const [what, how, slot] of [['history', 'text', repHistorySlotCode], ['date', 'rich', nextRepDateSlotCode]] as const) {
    it(`is not saved over a ${what} that is refused, and is when the second try is answered`, async () => {
      const at = 3; // read twice while the review is worked out, and once more right before it is written
      const always = itemWorld([], 0, calls(how, slot, at, 99, refuseIt));
      assert.equal(await always.next(), false);
      assert.deepEqual([always.reviews(), always.dateMoved(), always.state().said], [1, false, ['Not saved']]);
      const once = itemWorld([], 0, calls(how, slot, at, at, refuseIt));
      assert.equal(await once.next(), true);
      assert.deepEqual([once.reviews(), once.dateMoved()], [2, true]);
    });
  }

  it('is said, from the keyboard as well, when the reading is refused before it, and keeps its note', async () => {
    const w = itemWorld([], 0, calls('text', repHistorySlotCode, 2, 2, refuseIt));
    assert.equal(await w.next(), false);
    assert.deepEqual([w.reviews(), w.state().said, w.state().note], [1, ['Not saved'], 'typed']);
  });

  it('is saved, and not called “not saved”, when only a mark for the plugin itself is refused', async () => {
    const w = itemWorld();
    const set = w.plugin.storage.setSession;
    w.plugin.storage.setSession = async (k: string, v: any) => (/^plugin_/.test(k) ? Promise.reject(refusal()) : set(k, v));
    assert.equal(await w.next(), true);
    assert.deepEqual(w.state(), { reviews: 2, dateMoved: true, moved: 1, note: null, said: [] });
  });

  it('keeps every review when RemNote answered its reading of the history with nothing', async () => {
    const five = [9, 8, 7, 6, 5].map((d) => ({ date: Date.now() - d * DAY, scheduled: Date.now() - d * DAY, interval: 1 }));
    const w = itemWorld([], 0, calls('text', repHistorySlotCode, 1, 2, () => ''));
    w.slots[repHistorySlotCode] = [JSON.stringify(five)];
    assert.equal(await w.next(), true);
    assert.equal(w.reviews(), 6);
  });

  it('does not write over a history that is damaged text: it goes into the note of the new entry', async () => {
    const w = itemWorld();
    w.slots[repHistorySlotCode] = ['[{"date":1000,"sched'];
    assert.equal(await w.next(), true);
    const [entry, ...others] = JSON.parse(w.slots[repHistorySlotCode][0]);
    assert.deepEqual([others, entry.notes.includes('[{"date":1000,"sched'), entry.notes.startsWith('typed')], [[], true, true]);
  });

  it('keeps a date that the Rems Table moved while it was worked out', async () => {
    const w = itemWorld();
    const before = JSON.parse(w.slots[repHistorySlotCode][0]);
    const moved = { date: Date.now() - 50, scheduled: Date.now(), interval: 3, eventType: 'rescheduledInEditor' };
    w.slots[repHistorySlotCode] = [JSON.stringify([...before, moved])];
    await updateSRSDataForRem(w.plugin, 'item', Date.now() + 5 * DAY, [...before, { date: Date.now(), scheduled: Date.now(), interval: 5 }] as any);
    assert.deepEqual(JSON.parse(w.slots[repHistorySlotCode][0]).map((h: any) => h.eventType ?? 'review'), ['review', 'rescheduledInEditor', 'review']);
  });

  it('keeps a review synced in from the phone meanwhile, also one older than the last it had read (2026-12-30)', async () => {
    const w = itemWorld();
    const by = (daysAgo: number, over = {}) => ({ date: Date.now() - daysAgo * DAY, scheduled: Date.now() - daysAgo * DAY, interval: 1, ...over });
    const nine = by(9), one = by(1);
    w.slots[repHistorySlotCode] = [JSON.stringify([nine, by(2, { notes: 'on the phone' }), one])];
    await updateSRSDataForRem(w.plugin, 'item', Date.now() + 5 * DAY, [nine, one, by(0, { notes: 'here' })] as any);
    assert.deepEqual(JSON.parse(w.slots[repHistorySlotCode][0]).map((h: any) => [Math.round((Date.now() - h.date) / DAY), h.notes ?? '']), [[9, ''], [2, 'on the phone'], [1, ''], [0, 'here']]);
  });
});

describe('a Reschedule (2026-12-28)', () => {
  const job = (over: Partial<ReviewJob>): ReviewJob =>
    ({ id: 'j', remId: 'item', confirmedAt: Date.now(), kind: 'reschedule', intervalDays: 5, context: 'editor', reviewTimeSeconds: null, ...over }) as ReviewJob;

  it('whose date is refused leaves the priority as it was', async () => {
    const w = itemWorld([nextRepDateSlotCode]);
    await assert.rejects(runReviewJob(w.plugin, job({ newPriority: 60 } as any), new Map()));
    assert.deepEqual([w.slots[prioritySlotCode], w.dateMoved()], [['20'], false]);
  });

  it('that names no priority leaves the Rem’s own, and its entry carries that', async () => {
    const w = itemWorld();
    w.slots[prioritySlotCode] = ['40'];
    const cache = new Map<string, any>();
    await runReviewJob(w.plugin, job({ keepsInterval: true } as any), cache);
    const entry = JSON.parse(w.slots[repHistorySlotCode][0]).pop();
    assert.deepEqual([w.slots[prioritySlotCode], entry.priority, entry.keepsInterval, cache.get('item').priority], [['40'], 40, true, 40]);
  });

  it('that names one writes it, once the date stands', async () => {
    const w = itemWorld();
    await runReviewJob(w.plugin, job({ newPriority: 60 } as any), new Map());
    const entry = JSON.parse(w.slots[repHistorySlotCode][0]).pop();
    assert.deepEqual([w.slots[prioritySlotCode], entry.priority, entry.keepsInterval], [['60'], 60, undefined]);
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

  it('stays also when RemNote answers the reading of it with nothing (2026-12-28)', async () => {
    const w = dismissedWorld({});
    const get = w.rem.getPowerupProperty;
    w.rem.getPowerupProperty = async (c: string, s: string) => (c === dismissedPowerupCode && s === dismissedHistorySlotCode ? '' : get(c, s));
    await initIncrementalRem(w.plugin, w.rem);
    assert.equal(w.kept(), 3);
  });

  it('that cannot be read is not written over by the next dismissal: its text goes into the note of that (2026-12-28)', async () => {
    const broken = '[{"date":1000000000,"sched';
    const w = dismissedWorld({ raw: broken, tagged: true });
    await transferToDismissed(w.plugin, w.rem, HISTORY as any);
    const kept = JSON.parse(w.values.get(`${dismissedPowerupCode}/${dismissedHistorySlotCode}`)![0]);
    assert.deepEqual([kept.length, kept[3].eventType, kept[3].notes.includes(broken)], [4, 'dismissed', true]);
  });

  it('is what stands on the Rem, also where the caller read less of it (2026-12-28)', async () => {
    const w = dismissedWorld({ tagged: true });
    w.tags.delete(dismissedPowerupCode);
    w.values.clear();
    w.values.set(`${powerupCode}/${repHistorySlotCode}`, [JSON.stringify(HISTORY)]);
    const press = { date: Date.now(), scheduled: 1, eventType: 'rep' };
    await transferToDismissed(w.plugin, w.rem, [press] as any); // RemNote had answered with nothing
    assert.deepEqual(w.dates(`${dismissedPowerupCode}/${dismissedHistorySlotCode}`).slice(0, 4), [1e9, 2e9, 3e9, press.date]);
  });

  it('holds a sitting once, also when Dismiss is pressed again because the tag could not be taken off (2026-12-28)', async () => {
    const w = dismissedWorld({ tagged: true });
    const press = () => transferToDismissed(w.plugin, w.rem, [...HISTORY, { date: Date.now(), scheduled: 1, eventType: 'rep' }] as any);
    await press();
    await pause(20);
    await press();
    const kinds = JSON.parse(w.values.get(`${dismissedPowerupCode}/${dismissedHistorySlotCode}`)![0]).map((h: any) => h.eventType ?? 'review');
    assert.deepEqual(kinds, ['review', 'review', 'review', 'rep', 'dismissed']);
  });

  it('that RemNote does not take leaves no empty Dismissed tag behind (2026-12-28)', async () => {
    const w = dismissedWorld({ tagged: true, refuse: dismissedHistorySlotCode });
    w.tags.delete(dismissedPowerupCode);
    await assert.rejects(transferToDismissed(w.plugin, w.rem, HISTORY as any));
    assert.deepEqual([...w.tags], [powerupCode]);
  });

  it('is there once after a Dismiss that failed half-way and was pressed again', async () => {
    const w = dismissedWorld({ tagged: true });
    await transferToDismissed(w.plugin, w.rem, HISTORY as any);
    assert.deepEqual(w.dates(`${dismissedPowerupCode}/${dismissedHistorySlotCode}`).slice(0, 3), [1e9, 2e9, 3e9]);
    assert.equal(w.dates(`${dismissedPowerupCode}/${dismissedHistorySlotCode}`).length, 4, 'the three and the mark of the dismissal');
  });
});
