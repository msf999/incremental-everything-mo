/**
 * FORK-ONLY (2026-12-26): the Incremental tag taken off by hand while a job of the plugin runs (a paste being filled
 * in, a dismissal, a priority saved). RemNote takes the history away with the tag, and the change listener
 * (register/events.ts) stands down for the job: the plugin's own list has the last copy.
 */
import { ns, pause, quiet, sessionStore } from './sdk_test_fakes';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { allIncrementalRemKey, dismissedHistorySlotCode, dismissedPowerupCode, powerupCode } from './consts';
import { OPERATION_ACTIVE_KEY } from './operation_suppression';
const { registerGlobalRemChangedListener } = require('../register/events') as typeof import('../register/events');
const { loadIncrementalRemCache, catchUpIncRemCache, removeIncrementalRemCache } =
  require('./incremental_rem/cache') as typeof import('./incremental_rem/cache');
const { transferToDismissed } = require('./dismissed') as typeof import('./dismissed');
quiet();
// The plugin writes its stored copy of the list half a minute after a change; this file does not wait for that.
const later = global.setTimeout;
(global as any).setTimeout = (fn: () => void, ms = 0) => (ms < 30_000 ? later(fn, ms) : later(fn, ms).unref());

const HISTORY = JSON.stringify([1, 2].map((n) => ({ date: n * 1000, scheduled: n * 1000, nextRepMs: 2e12 })));

/** Two Incremental Rems with two reviews each, known to the plugin. */
async function start() {
  const { session, storage } = sessionStore();
  const tags = new Map(['a', 'b'].map((id) => [id, new Set([powerupCode])]));
  const values = new Map<string, any>(['a', 'b'].map((id) => [`${id}/${powerupCode}`, HISTORY]));
  const key = (id: string, c: string, s: string) => `${id}/${c === powerupCode ? c : s}`;
  let changed: any;
  const rem = (id: string): any => tags.has(id) ? {
    _id: id, parent: null, text: [id], updatedAt: 1,
    hasPowerup: async (c: string) => tags.get(id)!.has(c),
    addPowerup: async (c: string) => void tags.get(id)!.add(c),
    removePowerup: async (c: string) => void (tags.get(id)!.delete(c), values.delete(`${id}/${c}`)),
    getPowerupPropertyAsRichText: async () => [],
    getPowerupProperty: async (c: string, s: string) => values.get(key(id, c, s)) ?? '',
    setPowerupProperty: async (c: string, s: string, v: any[]) => void values.set(key(id, c, s), v[0]),
    getCards: async () => [], getSources: async () => [], getChildrenRem: async () => [], getTagRems: async () => [],
  } : undefined;
  const plugin: any = ns({
    rem: ns({ findOne: async (id: string) => rem(id) }),
    storage: ns(storage),
    richText: ns({ toString: async (t: any[]) => t.join(''), rem: () => ({ value: async () => ['d'] }) }),
    date: ns({ getDailyDoc: async () => ({ _id: 'd' }) }),
    kb: ns({ getCurrentKnowledgeBaseData: async () => ({ _id: 'kb' }) }),
    powerup: ns({ getPowerupByCode: async () => ({ taggedRem: async () => [...tags.keys()].filter((i) => tags.get(i)!.has(powerupCode)).map(rem) }) }),
    event: ns({ addListener: (_n: string, _k: any, f: any) => void (changed = f) }),
    settings: ns(), app: ns(), window: ns(), queue: ns(), widget: ns(),
    track: () => undefined,
  });
  registerGlobalRemChangedListener(plugin);
  await loadIncrementalRemCache(plugin);
  return {
    plugin, session, rem, tags, values,
    busyFor: (ms: number) => session.set(OPERATION_ACTIVE_KEY, Date.now() + ms),
    takeTagOff: async (id: string) => {
      await rem(id).removePowerup(powerupCode);
      await changed({ remId: id });
    },
    touch: (id: string) => changed({ remId: id }),
    pass: () => catchUpIncRemCache(plugin, 'on the clock'),
    listed: (id: string) => (session.get(allIncrementalRemKey) ?? []).some((r: any) => r.remId === id),
    /** What the Dismissed tag holds: the reviews, and how many marks of a dismissal. */
    kept: (id: string) => {
      if (!tags.get(id)!.has(dismissedPowerupCode)) return 'no Dismissed tag';
      const entries = JSON.parse(values.get(`${id}/${dismissedHistorySlotCode}`) ?? '[]');
      return [entries.filter((h: any) => h.date <= 2000).length, entries.filter((h: any) => h.eventType === 'dismissed').length];
    },
  };
}

describe('the history of a Rem whose tag was taken off by hand is kept on the Dismissed tag', () => {
  it('when nothing else goes on', async () => {
    const w = await start();
    await w.takeTagOff('a');
    await pause(1300);
    assert.deepEqual(w.kept('a'), [2, 1]);
  });

  it('when a job of the plugin runs, and the pass over the list comes next', async () => {
    const w = await start();
    w.busyFor(200);
    await w.takeTagOff('a');
    await pause(400);
    await w.pass();
    assert.equal(w.listed('a'), false);
    await w.touch('a');
    await pause(1300);
    assert.deepEqual(w.kept('a'), [2, 1]);
  });

  it('when a job runs, and nothing at all comes after it', async () => {
    const w = await start();
    w.busyFor(500);
    await w.takeTagOff('a');
    await pause(4500); // the job is long over, and the listener has looked at what it put aside
    assert.deepEqual([w.kept('a'), w.listed('a')], [[2, 1], false]);
  });

  it('when a job starts within the second after it', async () => {
    const w = await start();
    await w.takeTagOff('a');
    await pause(700);
    w.busyFor(800);
    await pause(4500);
    assert.deepEqual(w.kept('a'), [2, 1]);
  });

  // (2026-12-28) A Rem with both tags: dismissed long ago, made incremental again, and the old tag could not be taken
  // off; or tagged by hand on top of it. Reviewed since.
  for (const job of [false, true]) {
    it(`and with it the reviews since, from a Rem that has the Dismissed tag as well${job ? ', while a job runs' : ''}`, async () => {
      const w = await start();
      w.tags.get('a')!.add(dismissedPowerupCode);
      w.values.set(`a/${dismissedHistorySlotCode}`, HISTORY);
      const since = [5, 6, 7].map((n) => ({ date: n * 1000, scheduled: n * 1000, nextRepMs: 2e12 }));
      w.values.set(`a/${powerupCode}`, JSON.stringify([...JSON.parse(HISTORY), ...since]));
      await loadIncrementalRemCache(w.plugin);
      if (job) w.busyFor(500);
      await w.takeTagOff('a');
      await pause(job ? 4500 : 1500);
      const dates = JSON.parse(w.values.get(`a/${dismissedHistorySlotCode}`)).map((h: any) => h.date).filter((d: number) => d < 1e6);
      assert.deepEqual([dates, w.listed('a')], [[1000, 2000, 5000, 6000, 7000], false]);
    });
  }

  it('and is not kept twice when it was the plugin that dismissed the Rem', async () => {
    const w = await start();
    w.busyFor(500);
    const rem = w.rem('a');
    await transferToDismissed(w.plugin, rem, JSON.parse(HISTORY));
    await rem.removePowerup(powerupCode);
    await w.touch('a');
    await removeIncrementalRemCache(w.plugin, 'a');
    await pause(4500);
    await w.pass();
    assert.deepEqual(w.kept('a'), [2, 1]);
  });
});
