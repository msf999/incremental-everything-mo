/**
 * FORK-ONLY (2026-12-31, the fourth review's J10): the Incremental tag taken off by hand and typed again before the plugin has
 * looked. RemNote took the values with the tag, so the last copy is on the plugin's list, and the new tag is filled in from
 * there (register/events.ts, hand_tagged.ts). Four ways in which that copy was lost. On the stand-in of sdk_test_kept.ts.
 */
import { DAY, slot, world } from './sdk_test_kept';
import { pause } from './sdk_test_fakes';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { dismissedHistorySlotCode, dismissedPowerupCode, powerupCode, prioritySlotCode, repHistorySlotCode, rotationSlotCode } from './consts';
const { getIncrementalRemFromRem, handleNextRepetitionClick } = require('./incremental_rem') as typeof import('./incremental_rem');
const { catchUpIncRemCache, updateIncrementalRemCache } = require('./incremental_rem/cache') as typeof import('./incremental_rem/cache');
const { forgetHandTagged } = require('./hand_tagged') as typeof import('./hand_tagged');

const P = slot(powerupCode, prioritySlotCode), R = slot(powerupCode, rotationSlotCode);
const old = { date: Date.now() - 9 * DAY, scheduled: Date.now() - 9 * DAY, interval: 9, reviewTimeSeconds: 77 };
const history = (w: any): any[] =>
  [slot(dismissedPowerupCode, dismissedHistorySlotCode), slot(powerupCode, repHistorySlotCode)].flatMap((k) => JSON.parse(w.rems.r.values[k]?.[0] ?? '[]'));
/** Its priority, its Rotation and how many reviews it has. */
const kept = (w: any) => [w.rems.r.values[P]?.[0], w.rems.r.values[R]?.[0], history(w).filter((e) => !e.eventType).length];
const typeAgain = async (w: any, meanwhile?: () => unknown) => {
  await w.rem().removePowerup(powerupCode);
  void w.changed();
  await pause(300);
  w.rems.r.tags.add(powerupCode);
  void w.changed();
  await meanwhile?.();
  await pause(4000);
  w.session.set('plugin_operation_active', false);
  await pause(3200);
  await catchUpIncRemCache(w.plugin, 'on the clock');
};

describe('the tag taken off by hand and typed again at once', () => {
  it('nothing is lost', async () => {
    forgetHandTagged('r');
    const w = world({ history: [old] });
    await w.listen();
    await typeAgain(w);
    assert.deepEqual(kept(w), ['100', 'every 3 months', 1]);
  });
  it('… nor on a Rem that was tagged by hand earlier in the session', async () => {
    forgetHandTagged('r');
    const w = world();
    w.rems.r.tags.clear();
    w.rems.r.values = {};
    await w.listen();
    w.rems.r.tags.add(powerupCode);
    await w.changed();
    await pause(1900); // filled in
    w.session.set('plugin_operation_active', false);
    w.rems.r.values[P] = ['100'];
    w.rems.r.values[R] = ['every 3 months'];
    const now = async () => (await getIncrementalRemFromRem(w.plugin, w.rem()))!;
    await handleNextRepetitionClick(w.plugin, await now());
    await updateIncrementalRemCache(w.plugin, await now());
    await typeAgain(w);
    assert.deepEqual(kept(w), ['100', 'every 3 months', 1]);
  });
  it('… nor while a job of the plugin runs', async () => {
    forgetHandTagged('r');
    const w = world({ history: [old] });
    await w.listen();
    w.session.set('plugin_operation_active', true); // another Rem is being made incremental, say
    await typeAgain(w, async () => { await pause(1500); w.session.set('plugin_operation_active', false); });
    assert.deepEqual(kept(w), ['100', 'every 3 months', 1]);
  });
  it('… nor when a queue is opened, and the list read anew, before it is filled in', async () => {
    forgetHandTagged('r');
    const w = world({ history: [old] });
    await w.listen();
    await typeAgain(w, async () => { await pause(1500); await catchUpIncRemCache(w.plugin, 'queue entry'); });
    assert.deepEqual(kept(w), ['100', 'every 3 months', 1]);
  });
});
