/**
 * FORK-ONLY (2026-12-31, owner request): a dismissal by mistake, taken back with "Bring it back" on the card that the queue shows
 * for a dismissed item (incremental_rem/bring_back.ts). On the stand-in of sdk_test_kept.ts.
 */
import { DAY, slot, world } from './sdk_test_kept';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  allIncrementalRemKey, dismissedHistorySlotCode, dismissedPowerupCode, firstAddedSlotCode, nextRepDateSlotCode,
  originalIncrementalDateSlotCode, pdfStateSlotCode, powerupCode, prioritySlotCode, repHistorySlotCode, rotationSlotCode,
} from './consts';
const { runReviewJob } = require('./incremental_rem/review_jobs') as typeof import('./incremental_rem/review_jobs');
const { applyIncRemCacheChanges } = require('./incremental_rem/cache') as typeof import('./incremental_rem/cache');
const { withoutLastDismissal } = require('./incremental_rem/bring_back') as typeof import('./incremental_rem/bring_back');
const { getPendingReviewNote, setPendingReviewNote } = require('./history_notes') as typeof import('./history_notes');

const I = (name: string) => slot(powerupCode, name), D = slot(dismissedPowerupCode, dismissedHistorySlotCode);
const now = Date.now();
const old = { date: now - 9 * DAY, scheduled: now - 9 * DAY, interval: 9, reviewTimeSeconds: 77, nextRepMs: now };
const rep = { date: now - 60_000, scheduled: now - 2 * DAY, reviewTimeSeconds: 5, eventType: 'rep' };
const mark = { date: now - 59_000, scheduled: now - 59_000, eventType: 'dismissed', rotation: 'every 3 months', priority: 100 };
const state = (w: any) => [[...w.rems.r.tags], w.rems.r.values];
const bringBack = async (w: any) => {
  const changes = new Map();
  await runReviewJob(w.plugin, { id: `b${Math.random()}`, kind: 'bringBack', remId: 'r', confirmedAt: Date.now() }, changes);
  await applyIncRemCacheChanges(w.plugin, changes);
};
/** The days RemNote is asked a page for, as YYYY-MM-DD. */
const days = (w: any) => {
  const asked: string[] = [];
  const page = w.plugin.date.getDailyDoc;
  w.plugin.date.getDailyDoc = async (d: Date) => (asked.push(new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)), page(d));
  return asked;
};
const ymd = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

describe('"Bring it back" on a Rem dismissed in this session', () => {
  it('puts back all that stood on it, and no trace of the dismissal stays', async () => {
    const w = world({ history: [old] });
    await w.listen();
    // What only the hand knows: a First Added of one's own, a scheduler, a place in a PDF.
    for (const [name, text] of [[firstAddedSlotCode, { i: 'q', _id: 'day' }], [originalIncrementalDateSlotCode, { i: 'q', _id: 'day' }], ['scheduler', 'mult:2'], [pdfStateSlotCode, '{"v":1}']] as const)
      w.rems.r.values[I(name)] = [text];
    const before = structuredClone(state(w));
    let list: any[] = [{ key: 1, remId: 'r', time: 1, eventType: 'reviewed' }, { key: 2, remId: 'r', time: 1, eventType: 'created' }];
    w.plugin.kb.getCurrentKnowledgeBaseData = async () => ({ _id: 'kb' });
    const synced = w.plugin.storage.getSynced;
    w.plugin.storage.getSynced = async (k: string) => (k === 'incrementalHistoryData' ? list : synced(k));
    w.plugin.storage.setSynced = async (_k: string, v: any[]) => void (list = v);
    await setPendingReviewNote(w.plugin, 'r', 'a note for the review');
    await w.dismiss({ reviewTimeSeconds: 5 });
    assert.deepEqual([[...w.rems.r.tags], list[0].wasDismissed, await getPendingReviewNote(w.plugin, 'r')], [[dismissedPowerupCode], true, undefined]);

    const steps: string[] = [];
    w.plugin.app.transaction = async (code: () => Promise<unknown>) => { steps.push('step'); await code(); };
    await bringBack(w);
    assert.deepEqual(state(w), before);
    assert.deepEqual([steps, await getPendingReviewNote(w.plugin, 'r'), list.map((x) => [x.eventType, x.wasDismissed])],
      [['step'], 'a note for the review', [['reviewed', undefined], ['created', undefined]]]);
    const listed = w.session.get(allIncrementalRemKey).find((r: any) => r.remId === 'r');
    assert.deepEqual([listed.priority, listed.rotation, listed.history.length], [100, 'every 3 months', 1]);
  });
  it('a note typed since stays in the box', async () => {
    const w = world({ history: [old] });
    await setPendingReviewNote(w.plugin, 'r', 'the first');
    await w.dismiss({ reviewTimeSeconds: 5 });
    await setPendingReviewNote(w.plugin, 'r', 'the second');
    await bringBack(w);
    assert.equal(await getPendingReviewNote(w.plugin, 'r'), 'the second');
  });
  it('twice in a row, or on a Rem that is incremental, does nothing more', async () => {
    const w = world({ history: [old] });
    await w.dismiss();
    await bringBack(w);
    const once = structuredClone(state(w));
    await bringBack(w);
    assert.deepEqual(state(w), once);
  });
  it('is refused as a whole when RemNote refuses one of the values: dismissed as before', async () => {
    for (const refused of [prioritySlotCode, repHistorySlotCode]) {
      const w = world({ history: [old] });
      await w.dismiss();
      const before = structuredClone(state(w));
      const find = w.plugin.rem.findOne;
      w.plugin.rem.findOne = async (id: string) => {
        const rem = await find(id);
        return { ...rem, setPowerupProperty: async (c: string, s: string, v: any) => { if (s === refused) throw new Error('Plugin Error: refused'); return rem.setPowerupProperty(c, s, v); } };
      };
      await assert.rejects(bringBack(w), /refused/);
      assert.deepEqual(state(w), before);
    }
  });
});

describe('… dismissed on another device, or before a restart: from the history', () => {
  it('due on the day it was, with the priority and the Rotation of the mark', async () => {
    const w = world({ dismissed: [old, rep, mark] });
    const asked = days(w);
    await bringBack(w);
    assert.deepEqual(JSON.parse(w.rems.r.values[I(repHistorySlotCode)][0]), [old]);
    assert.deepEqual([[...w.rems.r.tags], w.rems.r.values[I(prioritySlotCode)], w.rems.r.values[I(rotationSlotCode)]], [[powerupCode], ['100'], ['every 3 months']]);
    assert.ok(w.rems.r.values[I(nextRepDateSlotCode)] && w.rems.r.values[I(firstAddedSlotCode)] && !(D in w.rems.r.values));
    assert.deepEqual(asked, [ymd(rep.scheduled), ymd(now), ymd(old.date)], 'the day it was due; today, and the day of its first entry for First Added');
  });
  it('without a review that ended with it: due where the newest entry had put it, else now', async () => {
    for (const [dismissed, due] of [[[{ ...old, nextRepMs: now + 20 * DAY }, mark], now + 20 * DAY], [[mark], now]] as const) {
      const w = world({ dismissed: dismissed as any });
      const asked = days(w);
      await bringBack(w);
      assert.equal(asked[0], ymd(due));
    }
  });
  it('is not done without a history that can be read, or without the Dismissed tag', async () => {
    const w = world({ dismissed: [old, mark] });
    w.rems.r.values[D] = ['not a history'];
    await assert.rejects(bringBack(w), /could not be read/);
    assert.deepEqual(state(w), [[dismissedPowerupCode], { [D]: ['not a history'] }]);
    const x = world();
    x.rems.r.tags.clear();
    await assert.rejects(bringBack(x), /not dismissed/);
  });
});

describe('a history without its last dismissal', () => {
  const kinds = (list: any[]) => withoutLastDismissal(list).history.map((e) => e.eventType ?? 'review').join(' ');
  const review = { date: 1, scheduled: 1 }, made = { ...review, eventType: 'madeIncremental' };
  for (const [what, history, left] of [
    ['the review that ended with it goes too', [made, review, rep, mark], 'madeIncremental review'],
    ['a review by Next before it stays', [made, review, mark], 'madeIncremental review'],
    ['an earlier dismissal stays, with its review', [rep, mark, made, rep, mark], 'rep dismissed madeIncremental'],
    ['what was added since stays', [review, rep, mark, { ...review, eventType: 'externalRep' }], 'review externalRep'],
    ['none in it: all of it', [made, review], 'madeIncremental review'],
  ] as const)
    it(what, () => assert.equal(kinds(history as any), left));
});
