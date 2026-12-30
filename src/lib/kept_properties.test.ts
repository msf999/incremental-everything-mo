/**
 * FORK-ONLY (2026-12-30, owner request): a dismissed Rem that is made incremental again has the Rotation and the
 * priority it had (dismissed/index.ts, incremental_rem/index.ts). Until then it took those of the nearest incremental
 * ancestor or the defaults, and one dismissed at priority 100 came back at 10.
 */
import { ns, pause, quiet, sessionStore } from './sdk_test_fakes';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  allIncrementalRemKey, dismissedHistorySlotCode, dismissedPowerupCode, ieSettingsValuesKey, nextRepDateSlotCode,
  powerupCode, prioritySlotCode, repHistorySlotCode, rotationSlotCode,
} from './consts';
const { initIncrementalRem } = require('./incremental_rem') as typeof import('./incremental_rem');
const { runReviewJob } = require('./incremental_rem/review_jobs') as typeof import('./incremental_rem/review_jobs');
const { transferToDismissed, keepHistoryOfUntagged } = require('./dismissed') as typeof import('./dismissed');
const { registerGlobalRemChangedListener } = require('../register/events') as typeof import('../register/events');
const { loadIncrementalRemCache } = require('./incremental_rem/cache') as typeof import('./incremental_rem/cache');
const { fillIn } = require('./hand_tagged') as typeof import('./hand_tagged');
quiet();
const later = global.setTimeout;
(global as any).setTimeout = (fn: () => void, ms = 0) => (ms < 30_000 ? later(fn, ms) : later(fn, ms).unref());

const DAY = 86400000;
const review = (daysAgo: number, over = {}) => ({ date: Date.now() - daysAgo * DAY, scheduled: Date.now() - daysAgo * DAY, ...over });
const slot = (code: string, name: string) => `${code}/${name}`;
type Values = Record<string, any>;

/** A Rem "r" under an Incremental Rem "parent" (priority 23, every 2 weeks). The default priority is 10. */
function world(o: { priority?: string; rotation?: string; history?: any[] | null; dismissed?: any[]; refuse?: string[] } = {}) {
  const { session, storage } = sessionStore();
  session.set(allIncrementalRemKey, []);
  const inc = (priority?: string, rotation?: string, history: any[] | null = []): Values => ({
    ...(priority === undefined ? {} : { [slot(powerupCode, prioritySlotCode)]: [priority] }),
    ...(rotation === undefined ? {} : { [slot(powerupCode, rotationSlotCode)]: [rotation] }),
    [slot(powerupCode, nextRepDateSlotCode)]: [{ i: 'q', _id: 'day' }],
    ...(history ? { [slot(powerupCode, repHistorySlotCode)]: [JSON.stringify(history)] } : {}),
  });
  const rems: Record<string, { tags: Set<string>; values: Values; parent: string | null }> = {
    parent: { tags: new Set([powerupCode]), parent: null, values: inc('23', 'every 2 weeks', [review(50)]) },
    r: o.dismissed
      ? { tags: new Set([dismissedPowerupCode]), parent: 'parent', values: { [slot(dismissedPowerupCode, dismissedHistorySlotCode)]: [JSON.stringify(o.dismissed)] } }
      : { tags: new Set([powerupCode]), parent: 'parent', values: inc(o.priority ?? '100', o.rotation ?? 'every 3 months', o.history === undefined ? [review(9, { interval: 9 })] : o.history) },
  };
  const rem = (id: string): any => {
    const at = rems[id];
    if (!at) return id === 'day' ? { _id: 'day', text: ['d'], hasPowerup: async () => false, getPowerupProperty: async () => '2027-01-01' } : undefined;
    const read = (c: string, s: string) => {
      if (o.refuse?.includes(s)) throw new Error('Plugin Error: refused');
      return at.values[slot(c, s)];
    };
    return {
      _id: id, parent: at.parent, text: [id], updatedAt: 1,
      hasPowerup: async (c: string) => at.tags.has(c),
      addPowerup: async (c: string) => void at.tags.add(c),
      // RemNote takes the properties away with the tag.
      removePowerup: async (c: string) => {
        at.tags.delete(c);
        for (const k of Object.keys(at.values)) if (k.startsWith(c + '/')) delete at.values[k];
      },
      getPowerupProperty: async (c: string, s: string) => { const v = read(c, s)?.[0]; return typeof v === 'string' ? v : ''; },
      getPowerupPropertyAsRichText: async (c: string, s: string) => read(c, s) ?? [],
      setPowerupProperty: async (c: string, s: string, v: any) => void (at.tags.add(c), (at.values[slot(c, s)] = v)),
      getSources: async () => [], getTagRems: async () => [], getChildrenRem: async () => [], getCards: async () => [],
      getParentRem: async () => (at.parent ? rem(at.parent) : undefined),
    };
  };
  let changed: any;
  const tagged = () => Object.keys(rems).filter((id) => rems[id].tags.has(powerupCode)).map(rem);
  const plugin: any = ns({
    rem: ns({ findOne: async (id: string) => rem(id), findMany: async (ids: string[]) => ids.map(rem).filter(Boolean) }),
    storage: ns({ ...storage, getSynced: async (k: string) => (k === ieSettingsValuesKey ? { 'default-priority': 10 } : undefined) }),
    richText: ns({ toString: async (t: any[]) => t.filter((x) => typeof x === 'string').join(''), rem: () => ({ value: async () => [{ i: 'q', _id: 'day' }] }) }),
    date: ns({ getDailyDoc: async () => rem('day') }),
    kb: ns({ getCurrentKnowledgeBaseData: async () => ({ _id: 'kb' }) }),
    powerup: ns({ getPowerupByCode: async () => ({ _id: 'tag', taggedRem: async () => tagged() }) }),
    event: ns({ addListener: (_n: string, _k: any, f: any) => void (changed = f) }),
    app: ns(), settings: ns(), window: ns(), queue: ns(), widget: ns(), track: () => undefined,
  });
  const text = (c: string, s: string) => rems.r.values[slot(c, s)]?.[0];
  return {
    plugin, session, rem: () => rem('r'), rems,
    /** As Opt+X in a document, or Dismiss Rem: the review job, with no review of its own. */
    dismiss: () => runReviewJob(plugin, { id: 'j', kind: 'dismiss', remId: 'r', confirmedAt: Date.now() } as any, new Map()),
    revive: async (options?: any) => (await initIncrementalRem(plugin, rem('r'), options), has()),
    mark: () => { const h = JSON.parse(text(dismissedPowerupCode, dismissedHistorySlotCode) ?? '[]'); return h[h.length - 1]; },
    listen: async () => { registerGlobalRemChangedListener(plugin); await loadIncrementalRemCache(plugin); },
    changed: () => changed({ remId: 'r' }),
  };
  function has() { return [rems.r.values[slot(powerupCode, prioritySlotCode)]?.[0], rems.r.values[slot(powerupCode, rotationSlotCode)]?.[0]]; }
}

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
    assert.deepEqual([asked, w.mark().rotation], [2, 'every 3 months']);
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
