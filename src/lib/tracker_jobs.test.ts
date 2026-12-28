/**
 * FORK-ONLY (2026-12-28): what Reschedule, Dismiss by keyboard and the Rems Table hand over is carried out by a tracker
 * in the hidden index frame (register/tracker.ts). One call refused by RemNote ended it for good: every later one was
 * shown as done, and nothing was saved. On the stand-in of sdk_test_queue.ts, whose trackers die as the SDK's do.
 */
import { due, makeWorld, pass } from './sdk_test_queue';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
console.error = () => undefined;
const sdk = require('@remnote/plugin-sdk');
const names: any = new Proxy({}, { get: (_t, k) => String(k) });
for (const k of ['SelectionType', 'RICH_TEXT_FORMATTING', 'SetRemType', 'PropertyType', 'PropertyLocation', 'RemColor', 'RemType', 'PORTAL_TYPE', 'QueueInteractionScore'])
  if (!sdk[k]) sdk[k] = names;
const C = require('./consts') as typeof import('./consts');

/** Reschedules two items; RemNote refuses the call `refuse`, once, at the first. (The save itself finds no slots here.) */
const run = async (refuse?: string) => {
  const w = makeWorld({ items: [due('a', 1), due('b', 2)], docs: {} });
  require('../register/tracker').registerIncrementalRemTracker(w.plugin);
  require('./notice').registerNoticeHost(w.plugin);
  await pass(5000);
  const { enqueueReviewJob, newReviewJobId, reviewJobStateFor } = require('./incremental_rem/review_jobs');
  const reschedule = async (id: string) => {
    void enqueueReviewJob(w.plugin, { id: newReviewJobId(id), kind: 'reschedule', remId: id, intervalDays: 9, context: 'queue', reviewTimeSeconds: 1, confirmedAt: Date.now() }).catch(() => undefined);
    await pass(20_000);
  };
  let n = 0;
  if (refuse) w.refuse = (call: string) => call === refuse && ++n === 1;
  await reschedule('a');
  await reschedule('b'); // nothing is refused any more
  let states: string[] = [];
  void Promise.all(['a', 'b'].map((id) => reviewJobStateFor(w.plugin, id))).then((s) => (states = s));
  await pass(100);
  return {
    refused: Math.min(n, 1),
    waiting: (w.session.get(C.pendingReviewJobQueueKey) ?? []).length,
    states,
    said: (w.session.get(C.noticesKey) ?? []).map((x: any) => x.message),
    standsDown: !!w.session.get('plugin_operation_active'),
  };
};
/** Carried out, and as nothing can be saved here: said, both times. */
const taken = (refused: number) => ({
  refused, waiting: 0, states: ['none', 'none'], standsDown: false,
  said: ['The new date of "a" could not be saved.', 'The new date of "b" could not be saved.'],
});

describe('a Reschedule is taken up', () => {
  it('when nothing is refused', async () => assert.deepEqual(await run(), taken(0)));
  for (const call of [
    `get ${C.pendingReviewJobQueueKey}`, `set ${C.pendingReviewJobQueueKey}`, 'set plugin_operation_active', `get ${C.noticesKey}`, `set ${C.noticesKey}`,
  ]) {
    it(`and so is the next one, when RemNote refuses “${call}” once`, async () => assert.deepEqual(await run(call), taken(1)));
  }
});

describe('Dismiss in the queue’s answer row', () => {
  it('is looked after by the hidden frame: the row’s own is gone before RemNote has answered', async () => {
    const w = makeWorld({ items: [due('a', 1)], docs: {} });
    const removed: string[] = [];
    w.plugin.rem.findOne = async (id: string) => ({
      _id: id, hasPowerup: async () => true, removePowerup: async (code: string) => void removed.push(code), text: [id],
      getPowerupProperty: async () => '', getPowerupPropertyAsRichText: async () => [],
    });
    require('../register/tracker').registerIncrementalRemTracker(w.plugin);
    await pass(5000);
    for (const remId of ['a', 'b']) {
      void w.plugin.storage.setSession(C.queueDismissalKey, { remId, name: remId, at: Date.now() });
      await pass(300);
    }
    await pass(5000);
    assert.deepEqual([removed, w.session.get(C.queueDismissalKey) ?? null], [[C.powerupCode, C.powerupCode], null]);
  });
});
