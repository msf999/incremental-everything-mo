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

/** Reschedules two items; RemNote refuses the `nth` call `refuse` from the first on. (The save itself finds no slots here.) */
const run = async (refuse?: string, nth = 1) => {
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
  if (refuse) w.refuse = (call: string) => call === refuse && ++n === nth;
  await reschedule('a');
  await reschedule('b'); // nothing is refused any more
  let states: string[] = [];
  void Promise.all(['a', 'b'].map((id) => reviewJobStateFor(w.plugin, id))).then((s) => (states = s));
  await pass(100);
  return {
    refused: n >= nth ? 1 : 0,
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
    // (2026-12-30) Whichever of its calls: the first is that of the function that hands the job over, which has tries of
    // its own. With the tracker's put back to `plugin.track` only the later ones notice.
    for (const nth of [1, 2, 3, 4, 5, 6])
      it(`and so is the next one, when RemNote refuses “${call}”, call no. ${nth}`, async () => {
        const r = await run(call, nth);
        if (nth === 1) assert.equal(r.refused, 1);
        assert.deepEqual(r, taken(r.refused));
      });
  }
});

describe('a dismissal is taken up (the button, Opt+X, Dismiss Rem, Remove from Queue)', () => {
  it('each of two in quick succession; one whose tag RemNote does not take off is said, and stays on the list', async () => {
    const w = makeWorld({ items: [due('a', 1), due('b', 2)], docs: {} });
    const tags: Record<string, Set<string>> = { a: new Set([C.powerupCode]), b: new Set([C.powerupCode]) };
    w.plugin.rem.findOne = async (id: string) => tags[id] && ({
      _id: id, text: [id], parent: null, getSources: async () => [], getTagRems: async () => [],
      hasPowerup: async (code: string) => tags[id].has(code), addPowerup: async (code: string) => void tags[id].add(code),
      removePowerup: async (code: string) => { if (id === 'a') throw new Error('Plugin Error: refused'); tags[id].delete(code); },
      getPowerupProperty: async () => '', getPowerupPropertyAsRichText: async () => [], setPowerupProperty: async () => undefined,
    });
    require('../register/tracker').registerIncrementalRemTracker(w.plugin);
    require('./notice').registerNoticeHost(w.plugin);
    await pass(5000);
    const { enqueueReviewJob, newReviewJobId } = require('./incremental_rem/review_jobs');
    for (const id of ['a', 'b']) {
      void enqueueReviewJob(w.plugin, { id: newReviewJobId(id), kind: 'dismiss', remId: id, rep: { reviewTimeSeconds: 1 }, confirmedAt: Date.now(), cardPriorityInheritance: false });
      await pass(20); // while the first is being carried out
    }
    await pass(20_000);
    const said = (w.session.get(C.noticesKey) ?? []).map((x: any) => `${x.title}: ${x.message}`);
    const listed = (w.session.get(C.allIncrementalRemKey) ?? w.session.get(C.allIncrementalRemSlimKey)).map((r: any) => r.remId);
    assert.deepEqual([tags.a.has(C.powerupCode), [...tags.b], said, listed.includes('a'), listed.includes('b')],
      [true, [C.dismissedPowerupCode], ['Dismissal not saved: "a" could not be dismissed.'], true, false]);
  });
});

describe('after a restart in the middle of a job (2026-12-31)', () => {
  it('nothing stands down for that job any more', async () => {
    const w = makeWorld({ items: [due('a', 1)], docs: {} });
    w.session.set('plugin_operation_active', true); // session storage outlives the plugin
    require('../register/tracker').registerIncrementalRemTracker(w.plugin);
    await pass(100);
    assert.equal(w.session.get('plugin_operation_active'), false);
  });
});

describe('"Bring it back" that cannot be done (2026-12-31)', () => {
  it('is said, and which job it was, so that the button can be pressed again', async () => {
    const w = makeWorld({ items: [due('a', 1)], docs: {} });
    w.plugin.rem.findOne = async (id: string) => ({
      _id: id, text: ['The item'], parent: null, hasPowerup: async (code: string) => code === C.dismissedPowerupCode,
      getPowerupProperty: async () => '', getPowerupPropertyAsRichText: async () => [],
    });
    require('../register/tracker').registerIncrementalRemTracker(w.plugin);
    require('./notice').registerNoticeHost(w.plugin);
    await pass(5000);
    void require('./incremental_rem/review_jobs').enqueueReviewJob(w.plugin, { id: 'job', kind: 'bringBack', remId: 'a', confirmedAt: Date.now() });
    await pass(20_000);
    const [said] = w.session.get(C.noticesKey);
    assert.deepEqual([said.title, said.message], ['Not brought back', '"The item" could not be brought back. It is still dismissed.']);
    assert.deepEqual(w.session.get(C.failedReviewJobsKey), [{ id: 'job', remId: 'a' }]);
  });
});

describe('the load of the list, refused once at the start', () => {
  for (const [what, job] of [['nothing else going on', false], ['a job running when it is tried again', true]] as const)
    it(`is made up for: ${what}`, async () => {
      // (2026-12-30) It gave way to the job and was never tried again: no Incremental Rem in any queue until a restart.
      const w = makeWorld({ items: [due('a', 1)], docs: {} });
      const cache = require('./incremental_rem/cache'), jobs = require('./incremental_rem/review_jobs');
      const real = [cache.loadIncrementalRemCache, jobs.runReviewJob];
      const loads: string[] = [];
      cache.loadIncrementalRemCache = async () => {
        await new Promise((r) => setTimeout(r, 1000));
        loads.push(loads.length ? 'loaded' : 'refused');
        if (loads.length === 1) throw new Error('Plugin Error: refused');
        return [];
      };
      jobs.runReviewJob = async () => { await new Promise((r) => setTimeout(r, 1500)); return {}; };
      require('../register/tracker').registerIncrementalRemTracker(w.plugin);
      await pass(900);
      if (job) void jobs.enqueueReviewJob(w.plugin, { id: 'j', kind: 'reschedule', remId: 'a', intervalDays: 3, context: 'queue', reviewTimeSeconds: 1, confirmedAt: Date.now() });
      await pass(10 * 60_000);
      [cache.loadIncrementalRemCache, jobs.runReviewJob] = real;
      assert.deepEqual(loads, ['refused', 'loaded']);
    });
});
