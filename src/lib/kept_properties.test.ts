/**
 * FORK-ONLY (2026-12-30, owner request): a dismissed Rem that is made incremental again has the Rotation and the
 * priority it had (dismissed/index.ts, incremental_rem/index.ts). Until then it took those of the nearest incremental
 * ancestor or the defaults, and one dismissed at priority 100 came back at 10.
 */
import { review, slot, world } from './sdk_test_kept';
import { pause } from './sdk_test_fakes';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { allIncrementalRemKey, dismissedPowerupCode, powerupCode, prioritySlotCode, repHistorySlotCode, rotationSlotCode } from './consts';
const { transferToDismissed, keepHistoryOfUntagged } = require('./dismissed') as typeof import('./dismissed');
const { loadIncrementalRemCache } = require('./incremental_rem/cache') as typeof import('./incremental_rem/cache');
const { fillIn } = require('./hand_tagged') as typeof import('./hand_tagged');

describe('a dismissed Rem that is made incremental again', () => {
  it('has the priority and the Rotation it had, not its parent\'s and not the defaults', async () => {
    const w = world();
    await w.dismiss();
    assert.deepEqual([[...w.rems.r.tags], w.mark().eventType, w.mark().priority, w.mark().rotation], [[dismissedPowerupCode], 'dismissed', 100, 'every 3 months']);
    assert.deepEqual(await w.revive(), ['100', 'every 3 months']);
    const history = JSON.parse(w.rems.r.values[slot(powerupCode, repHistorySlotCode)][0]);
    assert.deepEqual(history.map((h: any) => [h.eventType ?? 'review', h.priority]), [['review', undefined], ['dismissed', 100], ['madeIncremental', 100]]);
  });

  it('has them in the plugin\'s own list at once', async () => {
    const w = world();
    await w.dismiss();
    await w.revive();
    const listed = w.session.get(allIncrementalRemKey).find((r: any) => r.remId === 'r');
    assert.deepEqual([listed.priority, listed.rotation], [100, 'every 3 months']);
  });

  it('is Default again when it was, whatever the parent has', async () => {
    const w = world({ rotation: 'Default', priority: '0' });
    await w.dismiss();
    assert.deepEqual(await w.revive(), ['0', 'Default']);
  });

  it('takes a priority or a Rotation that is chosen for it', async () => {
    const w = world();
    await w.dismiss();
    assert.deepEqual(await w.revive({ priority: 7, rotation: 'sunday' }), ['7', 'sunday']);
  });

  it('has them also when it was never reviewed', async () => {
    const w = world({ history: null });
    await w.dismiss();
    assert.deepEqual([...w.rems.r.tags], [dismissedPowerupCode]);
    assert.deepEqual(await w.revive(), ['100', 'every 3 months']);
  });

  it('has them again after a second round, the newest ones', async () => {
    const w = world();
    await w.dismiss();
    await w.revive();
    w.rems.r.values[slot(powerupCode, prioritySlotCode)] = ['42'];
    w.rems.r.values[slot(powerupCode, rotationSlotCode)] = ['sunday'];
    await w.dismiss();
    assert.deepEqual(await w.revive(), ['42', 'sunday']);
  });

  it('when an older version dismissed it: the last priority of its reviews, and the Rotation as before this', async () => {
    const w = world({ dismissed: [review(30, { priority: 60 }), review(20, { priority: 80 }), review(10, { eventType: 'dismissed' })] });
    assert.deepEqual(await w.revive(), ['80', 'every 2 weeks']);
  });

  it('gets no Rotation from a dismissal before the last one', async () => {
    const w = world({ dismissed: [review(30, { eventType: 'dismissed', rotation: 'sunday', priority: 5 }), review(20), review(10, { eventType: 'dismissed' })] });
    assert.deepEqual(await w.revive(), ['5', 'every 2 weeks']);
  });

  it('when nothing about it is known: its parent\'s, as before', async () => {
    const w = world({ dismissed: [review(30), review(10, { eventType: 'dismissed' })] });
    assert.deepEqual(await w.revive(), ['23', 'every 2 weeks']);
  });

  it('by its tag, typed or pasted, has them too', async () => {
    const w = world();
    await w.dismiss();
    w.rems.r.tags.add(powerupCode);
    assert.deepEqual(await fillIn(w.plugin, ['r']), { filled: 1, failed: 0 });
    assert.deepEqual([w.rems.r.values[slot(powerupCode, prioritySlotCode)], w.rems.r.values[slot(powerupCode, rotationSlotCode)]], [['100'], ['every 3 months']]);
  });
});

describe('the Rotation and the priority to keep', () => {
  it('come from the plugin\'s list when the tag was taken off by hand', async () => {
    const w = world();
    await w.listen();
    await w.rem().removePowerup(powerupCode);
    await w.changed();
    await pause(1400);
    assert.deepEqual([w.mark()?.priority, w.mark()?.rotation], [100, 'every 3 months']);
    assert.deepEqual(await w.revive(), ['100', 'every 3 months']);
  });

  it('and where a job had to look after it', async () => {
    const w = world();
    await w.listen();
    await w.rem().removePowerup(powerupCode);
    await keepHistoryOfUntagged(w.plugin, w.rem());
    assert.deepEqual([w.mark()?.priority, w.mark()?.rotation], [100, 'every 3 months']);
  });

  it('are left out where the plugin only guesses: a priority it could not read, a Rotation that is empty', async () => {
    const w = world({ priority: '', rotation: '' });
    await w.listen();
    const [listed] = w.session.get(allIncrementalRemKey).filter((r: any) => r.remId === 'r');
    assert.equal(listed.prioritySource, 'fallback');
    await w.rem().removePowerup(powerupCode);
    await keepHistoryOfUntagged(w.plugin, w.rem());
    assert.deepEqual(['priority' in w.mark(), 'rotation' in w.mark()], [false, false]);
    assert.deepEqual(await w.revive(), ['23', 'every 2 weeks']);
  });

  it('are asked for once more when RemNote answers with nothing', async () => {
    const w = world();
    const rem = w.rem();
    let asked = 0;
    const once = { ...rem, getPowerupPropertyAsRichText: async (c: string, s: string) => (s === rotationSlotCode && !asked++ ? [] : rem.getPowerupPropertyAsRichText(c, s)) };
    await transferToDismissed(w.plugin, once, [review(9)] as any);
    // (2026-12-31) The third time is for what "Bring it back" writes again (bring_back.test.ts).
    assert.deepEqual([asked, w.mark().rotation], [3, 'every 3 months']);
  });

  it('are no reason to stop a dismissal: the reviews are kept without the one that is refused, or without both', async () => {
    const one = world({ refuse: [rotationSlotCode] });
    await transferToDismissed(one.plugin, one.rem(), [review(9)] as any);
    assert.deepEqual([one.mark().eventType, one.mark().priority, 'rotation' in one.mark()], ['dismissed', 100, false]);
    const both = world({ refuse: [rotationSlotCode, prioritySlotCode] });
    await transferToDismissed(both.plugin, both.rem(), [review(9)] as any);
    assert.deepEqual([both.mark().eventType, 'priority' in both.mark(), 'rotation' in both.mark()], ['dismissed', false, false]);
  });
});
