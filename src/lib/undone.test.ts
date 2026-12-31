/**
 * FORK-ONLY (2026-12-31, the fourth review's J1 to J6, J9, J11 to J13, and what its check found): what is left of a Rem when
 * its changes are taken back with Cmd+Z, wholly or in part, and brought again with redo. On the stand-in of sdk_test_kept.ts:
 * an undo is what RemNote does, the tags and values of before put back, and the event for it.
 */
import { DAY, slot, world } from './sdk_test_kept';
import { pause } from './sdk_test_fakes';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  allIncrementalRemKey, dismissedDateSlotCode, dismissedHistorySlotCode, dismissedPowerupCode, nextRepDateSlotCode,
  pendingReviewJobQueueKey, powerupCode, prioritySlotCode, repHistorySlotCode, rotationSlotCode, skippedAwayFromKey,
} from './consts';
const { getIncrementalRemFromRem, handleNextRepetitionClick, rescheduleWithoutReview, setCurrentIncrementalRem } = require('./incremental_rem') as typeof import('./incremental_rem');
const { toggleIncrementalRem } = require('./menu_hub_actions') as typeof import('./menu_hub_actions');
const { catchUpIncRemCache } = require('./incremental_rem/cache') as typeof import('./incremental_rem/cache');
const { runReviewJob } = require('./incremental_rem/review_jobs') as typeof import('./incremental_rem/review_jobs');
const { forgetHandTagged } = require('./hand_tagged') as typeof import('./hand_tagged');
const { getPendingReviewNote, setPendingReviewNote } = require('./history_notes') as typeof import('./history_notes');

const D = slot(dismissedPowerupCode, dismissedHistorySlotCode), I = slot(powerupCode, repHistorySlotCode);
const P = slot(powerupCode, prioritySlotCode), R = slot(powerupCode, rotationSlotCode), N = slot(powerupCode, nextRepDateSlotCode);
const entries = (w: any, k: string): any[] => JSON.parse(w.rems.r.values[k]?.[0] ?? '[]');
const all = (w: any) => [...entries(w, D), ...entries(w, I)];
const kinds = (list: any[]) => list.map((e) => e.eventType ?? 'review').join(' ');
const tags = (w: any) => [...w.rems.r.tags].sort().join('+');
const has = (w: any) => [w.rems.r.values[P]?.[0], w.rems.r.values[R]?.[0]];
const T0 = Date.now();
const old = { date: T0 - 9 * DAY, scheduled: T0 - 9 * DAY, interval: 9, reviewTimeSeconds: 77 };
const mark = { date: T0 - 3 * DAY, scheduled: T0 - 3 * DAY, eventType: 'dismissed', rotation: 'every 3 months', priority: 100 };
/** The listener looks a second after the last change. */
const seen = async (w: any) => { w.session.set('plugin_operation_active', false); await w.changed(); await pause(1400); };
const untag = async (w: any) => { await w.rem().removePowerup(powerupCode); await seen(w); };
const now = (w: any) => ({ tags: new Set(w.rems.r.tags as Set<string>), values: structuredClone(w.rems.r.values) });
const put = async (w: any, state: ReturnType<typeof now>) => {
  w.rems.r.tags = new Set(state.tags);
  w.rems.r.values = structuredClone(state.values);
  await seen(w);
};
const item = async (w: any) => (await getIncrementalRemFromRem(w.plugin, w.rem()))!;
const next = async (w: any) => assert.equal(await handleNextRepetitionClick(w.plugin, await item(w)), true);
const listed = (w: any) => w.session.get(allIncrementalRemKey).find((r: any) => r.remId === 'r');
/** The writes in the order in which they are made; those in one step for RemNote's undo in brackets. */
const steps = (w: any) => {
  const out: string[] = [];
  let open: string[] | undefined;
  const note = (what: string) => void (open ?? out).push(what);
  w.plugin.app.transaction = async (code: () => Promise<unknown>) => { open = []; await code(); out.push(`[${open.join(' ')}]`); open = undefined; };
  const find = w.plugin.rem.findOne;
  w.plugin.rem.findOne = async (id: string) => {
    const rem = await find(id);
    return id !== 'r' ? rem : {
      ...rem,
      setPowerupProperty: async (c: string, s: string, v: any) => (note(s), rem.setPowerupProperty(c, s, v)),
      addPowerup: async (c: string) => (note(`+${c}`), rem.addPowerup(c)),
      removePowerup: async (c: string) => (note(`-${c}`), rem.removePowerup(c)),
    };
  };
  return out;
};

describe('the tag taken off by hand', () => {
  it('is one step: the Dismissed tag, the history and the day', async () => {
    const w = world({ history: [old] });
    const seenSteps = steps(w);
    await w.listen();
    await untag(w);
    assert.deepEqual(seenSteps, [`[+dismissed ${dismissedHistorySlotCode} ${dismissedDateSlotCode}]`]);
  });
  for (const [what, gone] of [
    ['the step', undefined], ['half of it, as in an older version', [slot(dismissedPowerupCode, dismissedDateSlotCode), D]],
  ] as const)
    it(`${what} taken back, and Opt+X: its reviews, priority and Rotation are there`, async () => {
      const w = world({ history: [old] });
      await w.listen();
      await untag(w);
      assert.equal(tags(w), dismissedPowerupCode);
      if (gone) for (const k of gone) delete w.rems.r.values[k];
      else (w.rems.r.tags.clear(), (w.rems.r.values = {}));
      await seen(w);
      assert.deepEqual([...(await w.revive()), all(w).some((e) => e.date === old.date)], ['100', 'every 3 months', true]);
    });
  it('is kept, with its Rotation, when the plugin’s list is refused at that moment', async () => {
    const w = world({ history: [old] });
    await w.listen();
    const get = w.plugin.storage.getSession;
    let n = 0;
    w.plugin.storage.getSession = async (k: string) => { if (k === allIncrementalRemKey && ++n === 2) throw new Error('Plugin Error: refused'); return get(k); };
    await untag(w);
    assert.ok(n >= 2);
    assert.equal(w.mark()?.rotation, 'every 3 months');
  });
});

describe('Opt+X taken back', () => {
  // Its steps, newest first: the Dismissed tag off, Rotation, First Added, history, priority, next date, the tag.
  for (const [presses, gone] of [[2, [R]], [4, [R, I]]] as [number, string[]][])
    it(`on a dismissed Rem, ${presses} presses, and dismissed again: it keeps its Rotation and its priority`, async () => {
      const w = world({ dismissed: [old, mark] });
      const before = now(w);
      assert.deepEqual(await w.revive(), ['100', 'every 3 months']);
      w.rems.r.tags.add(dismissedPowerupCode);
      w.rems.r.values[D] = before.values[D];
      for (const k of gone) delete w.rems.r.values[k];
      await w.dismiss();
      assert.equal(tags(w), dismissedPowerupCode);
      assert.deepEqual(await w.revive(), ['100', 'every 3 months']);
    });
  it('on a dismissed Rem, as a whole: no session and no second dismissal in its history', async () => {
    const w = world({ dismissed: [old, mark] });
    await w.listen();
    const before = now(w);
    await w.revive();
    await seen(w);
    await put(w, before);
    assert.equal(kinds(entries(w, D)), 'review dismissed');
  });
  it('on a plain Rem, as a whole: a plain Rem, without a Dismissed tag', async () => {
    const w = world();
    w.rems.r.tags.clear();
    w.rems.r.values = {};
    const plain = now(w);
    await w.listen();
    await w.revive();
    assert.equal(tags(w), powerupCode);
    await seen(w);
    await put(w, plain);
    assert.deepEqual([tags(w), w.rems.r.values], ['', {}]);
  });
  it('and a rest one press before the end: nothing is filled in again', async () => {
    forgetHandTagged('r');
    const w = world();
    w.rems.r.tags.clear();
    w.rems.r.values = {};
    await w.listen();
    await w.revive();
    await seen(w);
    await put(w, { tags: new Set([powerupCode]), values: {} });
    await pause(2500);
    assert.deepEqual([tags(w), w.rems.r.values], [powerupCode, {}]);
  });
});

describe('a dismissal taken back', () => {
  it('has its note in the box again; brought back with redo it is not noted a second time', async () => {
    const w = world({ history: [old] });
    await w.listen();
    const before = now(w);
    await setPendingReviewNote(w.plugin, 'r', 'what I thought of it');
    await w.dismiss({ reviewTimeSeconds: 5 });
    const after = now(w);
    assert.equal(entries(w, D).pop().notes, 'what I thought of it');
    await put(w, before);
    assert.equal(await getPendingReviewNote(w.plugin, 'r'), 'what I thought of it');
    w.rems.r.values[R] = ['sunday']; // another Rotation on the list than on the mark
    await catchUpIncRemCache(w.plugin, 'on the clock');
    await put(w, after);
    assert.deepEqual([kinds(entries(w, D)), await getPendingReviewNote(w.plugin, 'r'), listed(w)], ['review rep dismissed', undefined, undefined]);
  });
  it('that arrives in pieces from another device does not bring the Rem back', async () => {
    forgetHandTagged('r');
    const w = world({ history: [old] });
    await w.listen();
    w.rems.r.values = {}; // the properties first, the tag not yet
    await w.changed();
    await pause(3500);
    assert.deepEqual(w.rems.r.values, {});
  });
});

describe('a review or a new date taken back', () => {
  const reschedule = (w: any) => runReviewJob(w.plugin, { id: `j${Math.random()}`, remId: 'r', confirmedAt: Date.now(), kind: 'reschedule', intervalDays: 40, context: 'editor', reviewTimeSeconds: null } as any, new Map());
  it('Reschedule is one step; after Next the date goes first, and the item is due again', async () => {
    const w = world({ history: [old] });
    const seenSteps = steps(w);
    await reschedule(w);
    await next(w);
    assert.deepEqual(seenSteps, [`[${repHistorySlotCode} ${nextRepDateSlotCode}]`, repHistorySlotCode, nextRepDateSlotCode]);
  });
  // The day page of the stand-in is one for every date, so whatever is written the Rem has the date of before: the one step.
  const dateOnly = async (move: (w: any) => Promise<unknown>, spoil: (w: any) => void = () => undefined) => {
    const w = world({ history: [old] });
    await w.listen();
    await move(w);
    w.session.set('plugin_updating_srs_data', false); // three seconds later
    spoil(w);
    await seen(w);
    return kinds(entries(w, I));
  };
  it('the date alone, after Next, a Reschedule or a Skip to another day, is not one changed by hand', async () => {
    const { updateIncrementalRemCache } = require('./incremental_rem/cache');
    const far = (w: any) => updateIncrementalRemCache(w.plugin, { ...listed(w), nextRepDate: Date.now() + 40 * DAY, history: entries(w, I) });
    assert.equal(await dateOnly(async (w) => (await next(w), far(w))), 'review review');
    assert.equal(await dateOnly(async (w) => (await reschedule(w), far(w))), 'review rescheduledInEditor');
    const skip = async (w: any) => { await rescheduleWithoutReview(w.plugin, await item(w), 40); };
    assert.equal(await dateOnly(skip), 'review');
    assert.equal(await dateOnly(skip, (w) => w.session.delete(skippedAwayFromKey('r'))), 'review manualDateReset', 'the test itself: without the note it is one');
  });
  it('the entry alone neither', async () => {
    const w = world({ history: [old] });
    await w.listen();
    const { applyIncRemCacheChanges } = require('./incremental_rem/cache');
    // Two reschedules, the later one and the history entry of the earlier one undone: its date is the next step.
    const moved = Date.parse('2027-02-05T00:00');
    const entry = (ago: number) => ({ date: T0 - ago, scheduled: T0, interval: 5, eventType: 'rescheduledInEditor' as const, nextRepMs: moved });
    await applyIncRemCacheChanges(w.plugin, new Map([['r', { ...listed(w), nextRepDate: moved, history: [old, entry(2000), entry(1000)] }]]));
    await seen(w);
    assert.equal(kinds(entries(w, I)), 'review');
  });
  it('does not come back with the tag taken off by hand; one brought again with redo is kept then', async () => {
    const w = world({ history: [old] });
    await w.listen();
    const before = now(w);
    await next(w);
    await seen(w);
    const after = now(w);
    await put(w, before);
    assert.equal(kinds(listed(w).history), 'review');
    await untag(w);
    assert.equal(kinds(entries(w, D)), 'review dismissed');
    const x = world({ history: [old] });
    await x.listen();
    await put(x, after);
    await untag(x);
    assert.equal(kinds(entries(x, D)), 'review review dismissed');
  });
});

describe('a value typed into a property row', () => {
  it('is on the plugin’s list at once, and comes back with the Rem', async () => {
    const w = world({ history: [old] });
    w.rems.row = { tags: new Set(), values: {}, parent: 'r', text: [{ i: 'q', _id: 'the property' }] };
    await w.listen();
    w.rems.r.values[R] = ['sunday'];
    w.rems.r.values[P] = ['7'];
    await w.changed('row');
    await pause(400);
    assert.deepEqual([listed(w).priority, listed(w).rotation], [7, 'sunday']);
    await untag(w);
    assert.deepEqual(await w.revive(), ['7', 'sunday']);
  });
  it('a line typed under the Rem is none, and costs no look at it', async () => {
    const w = world({ history: [old] });
    w.rems.line = { tags: new Set(), values: {}, parent: 'r' };
    await w.listen();
    w.rems.r.values[R] = ['sunday'];
    await w.changed('line');
    await pause(400);
    assert.equal(listed(w).rotation, 'every 3 months');
  });
});

describe('a Rem with both tags', () => {
  const both = (over = {}) => {
    const w = world({ history: [{ ...old, ...over }] });
    w.rems.r.tags.add(dismissedPowerupCode);
    w.rems.r.values[D] = [JSON.stringify([old, mark])];
    return w;
  };
  it('a note corrected in the Repetition History, which writes the Incremental tag’s, is kept by the next dismissal', async () => {
    const w = both({ notes: 'corrected' });
    await w.dismiss();
    assert.equal(entries(w, D).find((e) => e.date === old.date)?.notes, 'corrected');
  });
  it('a new Rotation and nothing else since is kept when the tag is taken off by hand', async () => {
    const w = both();
    w.rems.r.values[R] = ['sunday'];
    await w.listen();
    await untag(w);
    assert.equal((await w.revive())[1], 'sunday');
  });
});

describe('what lies on top of the person’s own steps', () => {
  it('an item of the queue goes onto the History list once, however often it is drawn anew', async () => {
    const w = world();
    const written: string[] = [];
    w.plugin.storage.setSynced = async (_k: string, list: any[]) => void written.push(list[0].remId);
    // Typed into with ✎ Edit, it is drawn anew twice for a word.
    for (const id of ['A', 'A', 'A', 'B', undefined, 'B', 'A']) { await setCurrentIncrementalRem(w.plugin, id); await pause(5); }
    assert.deepEqual(written, ['A', 'B', 'A']);
  });
  it('“Toggle” in the Incremental RemNote… menu dismisses with the job that every dismissal has, not by taking the tag off', async () => {
    const w = world({ history: [old] });
    await toggleIncrementalRem(w.plugin, 'r');
    assert.equal(tags(w), powerupCode);
    assert.deepEqual(w.session.get(pendingReviewJobQueueKey).map((job: any) => [job.kind, job.remId, job.rep]), [['dismiss', 'r', undefined]]);
  });
});
