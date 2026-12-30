/**
 * FORK-ONLY (2026-12-23): the cache catching up with changes this plugin did not make (cache.ts,
 * "Catching up"; R-061, R-068), and the two rules added to the warm start (R-041, leads a and b).
 * The fake plugin is warm_load.test.ts's, with Rems that can lose their tag. Run with upstream's tests.
 */
import '../sdk_test_env';
import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  catchUpIncRemCache, dropIncRemFromCache, loadIncrementalRemCache, removeIncrementalRemCache, updateIncrementalRemCache,
} from './cache';
import { markIncRemDirty, takeMarkedSinceCatchUp } from './persistence';
import { allIncrementalRemKey, allIncrementalRemSlimKey } from '../consts';
import { OPERATION_ACTIVE_KEY } from '../operation_suppression';
import { IncrementalRem } from './types';

type Entry = { date: number; scheduled: number; nextRepMs?: number };
type FakeRem = { _id: string; updatedAt: number; priority: number | null; history: Entry[]; tagged: boolean };

const DAY = 86400000;
const NEXT = 2_000_000_000_000;

function makeWorld(count: number) {
  const rems = new Map<string, FakeRem>();
  const add = (id: string, over: Partial<FakeRem> = {}) =>
    rems.set(id, {
      _id: id,
      updatedAt: 1000,
      priority: 50,
      history: [{ date: 500, scheduled: 400, nextRepMs: NEXT }],
      tagged: true,
      ...over,
    });
  for (let i = 0; i < count; i++) add(`rem${i}`);
  const local = new Map<string, unknown>();
  const session = new Map<string, unknown>();
  const stats = { slotReads: 0, cacheWrites: 0 };
  /** Called while a Rem's slots are being read. */
  const hooks: { onSlotRead?: (id: string) => void | Promise<void> } = {};

  const call = async <T>(value: T): Promise<T> => {
    await new Promise((r) => setImmediate(r));
    return value;
  };
  const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

  const pluginRem = (r: FakeRem) => ({
    _id: r._id,
    updatedAt: r.updatedAt,
    parent: null,
    hasPowerup: () => call(!!rems.get(r._id)?.tagged),
    getPowerupPropertyAsRichText: async (_code: string, slot: string) => {
      stats.slotReads++;
      const p = rems.get(r._id)!.priority;
      return call(slot === 'priority' && p !== null ? [String(p)] : []);
    },
    getPowerupProperty: async () => {
      stats.slotReads++;
      const value = JSON.stringify(rems.get(r._id)!.history);
      await hooks.onSlotRead?.(r._id);
      return call(value);
    },
  });

  const plugin: any = {
    kb: { getCurrentKnowledgeBaseData: () => call({ _id: 'kb1' }) },
    powerup: {
      getPowerupByCode: () =>
        call({ taggedRem: () => call([...rems.values()].filter((r) => r.tagged).map(pluginRem)) }),
    },
    rem: { findOne: (id: string) => call(rems.has(id) ? pluginRem(rems.get(id)!) : undefined) },
    richText: { toString: (rt: string[]) => call(rt.join('')) },
    storage: {
      getLocal: (k: string) => call(clone(local.get(k))),
      setLocal: (k: string, v: unknown) => call(void local.set(k, clone(v))),
      getSession: (k: string) => call(clone(session.get(k))),
      setSession: (k: string, v: unknown) => {
        if (k === allIncrementalRemKey) stats.cacheWrites++;
        return call(void session.set(k, clone(v)));
      },
    },
  };
  const cached = () => new Map((session.get(allIncrementalRemKey) as IncrementalRem[]).map((r) => [r.remId, r]));
  const slimIds = () => (session.get(allIncrementalRemSlimKey) as { remId: string }[]).map((r) => r.remId);
  return { rems, add, plugin, stats, session, local, hooks, cached, slimIds };
}

/** Loads, and runs the copy's write (on a 30 s timer) right away. */
async function loadAndPersist(plugin: any) {
  const realSetTimeout = global.setTimeout;
  const deferred: (() => void)[] = [];
  (global as any).setTimeout = (fn: () => void, ms: number) =>
    ms >= 30_000 ? (deferred.push(fn), 0) : realSetTimeout(fn, ms);
  try {
    await loadIncrementalRemCache(plugin);
    deferred.forEach((fn) => fn());
    for (let i = 0; i < 60; i++) await new Promise((r) => setImmediate(r));
  } finally {
    (global as any).setTimeout = realSetTimeout;
  }
}

const review = (r: FakeRem, date: number, next: number, updatedAt: number) => {
  r.history.push({ date, scheduled: NEXT, nextRepMs: next });
  r.updatedAt = updatedAt;
};

describe('the Incremental Rem cache catches up', () => {
  it('reads nothing but the tag list when nothing has changed', async () => {
    const w = makeWorld(200);
    await loadAndPersist(w.plugin);
    w.stats.slotReads = 0;
    w.stats.cacheWrites = 0;
    await catchUpIncRemCache(w.plugin, 'test');
    assert.equal(w.stats.slotReads, 0);
    assert.equal(w.stats.cacheWrites, 0);
  });

  it('takes over a review, a new Incremental Rem and a dismissal made on another device', async () => {
    const w = makeWorld(200);
    await loadAndPersist(w.plugin);
    // The other device's clock, behind everything here: the value is another one, not a newer one.
    review(w.rems.get('rem3')!, 900, NEXT + 9 * DAY, 990);
    w.add('fromPhone', { priority: 7 });
    w.rems.get('rem9')!.tagged = false;
    w.stats.slotReads = 0;
    await catchUpIncRemCache(w.plugin, 'test');
    const cache = w.cached();
    assert.equal(cache.get('rem3')!.nextRepDate, NEXT + 9 * DAY);
    assert.equal(cache.get('fromPhone')!.priority, 7);
    assert.equal(cache.has('rem9'), false);
    assert.equal(cache.size, 200);
    assert.deepEqual(w.slimIds().sort(), [...cache.keys()].sort()); // the queue reads the slim list
    assert.ok(w.stats.slotReads <= 2 * 5, `read ${w.stats.slotReads} slots`);

    // Once is enough.
    w.stats.slotReads = 0;
    w.stats.cacheWrites = 0;
    await catchUpIncRemCache(w.plugin, 'test');
    assert.equal(w.stats.slotReads, 0);
    assert.equal(w.stats.cacheWrites, 0);
  });

  it('drops a deleted Rem', async () => {
    const w = makeWorld(50);
    await loadAndPersist(w.plugin);
    w.rems.delete('rem4');
    await catchUpIncRemCache(w.plugin, 'test');
    assert.equal(w.cached().has('rem4'), false);
  });

  it('removes nothing when RemNote answers with part of the list, or with none', async () => {
    const w = makeWorld(50);
    await loadAndPersist(w.plugin);
    const whole = w.plugin.powerup.getPowerupByCode;
    w.plugin.powerup.getPowerupByCode = async () => {
      const powerup = await whole();
      return { taggedRem: async () => (await powerup.taggedRem()).slice(0, 20) };
    };
    await catchUpIncRemCache(w.plugin, 'test');
    assert.equal(w.cached().size, 50);
    w.plugin.powerup.getPowerupByCode = async () => ({ taggedRem: async () => [] });
    await catchUpIncRemCache(w.plugin, 'test');
    assert.equal(w.cached().size, 50);
  });

  it('picks up a property row edited by hand here, which leaves the value as it was', async () => {
    const w = makeWorld(50);
    await loadAndPersist(w.plugin);
    takeMarkedSinceCatchUp();
    w.rems.get('rem5')!.priority = 99;
    await catchUpIncRemCache(w.plugin, 'test');
    assert.equal(w.cached().get('rem5')!.priority, 50); // nothing says so …
    markIncRemDirty(w.plugin, 'rem5'); // … but the listener does
    await catchUpIncRemCache(w.plugin, 'test');
    assert.equal(w.cached().get('rem5')!.priority, 99);
  });

  it('does not undo a review that another frame saves while it is reading', async () => {
    const w = makeWorld(50);
    await loadAndPersist(w.plugin);
    const rem = w.rems.get('rem6')!;
    rem.updatedAt = 2000; // its text was edited, say: the pass reads it again
    w.hooks.onSlotRead = async (id) => {
      if (id !== 'rem6') return;
      w.hooks.onSlotRead = undefined;
      // After this read of the history: the review reaches the Rem and the button patches the cache.
      review(rem, Date.now(), NEXT + 30 * DAY, 3000);
      await updateIncrementalRemCache(w.plugin, {
        remId: 'rem6',
        nextRepDate: NEXT + 30 * DAY,
        history: JSON.parse(JSON.stringify(rem.history)),
      });
    };
    await catchUpIncRemCache(w.plugin, 'test');
    assert.equal(w.cached().get('rem6')!.nextRepDate, NEXT + 30 * DAY);
    assert.equal(w.cached().get('rem6')!.history!.length, 2);
    // And the pass after that agrees.
    await catchUpIncRemCache(w.plugin, 'test');
    assert.equal(w.cached().get('rem6')!.nextRepDate, NEXT + 30 * DAY);
  });

  it('takes over a history entry deleted on another device', async () => {
    const w = makeWorld(50);
    review(w.rems.get('rem8')!, 700, NEXT + 5 * DAY, 1100);
    await loadAndPersist(w.plugin);
    w.rems.get('rem8')!.history.pop();
    w.rems.get('rem8')!.updatedAt = 1200;
    await catchUpIncRemCache(w.plugin, 'test');
    assert.equal(w.cached().get('rem8')!.history!.length, 1);
    assert.equal(w.cached().get('rem8')!.nextRepDate, NEXT);
  });

  it('stands aside while a plugin job is writing', async () => {
    const w = makeWorld(50);
    await loadAndPersist(w.plugin);
    w.rems.get('rem2')!.tagged = false;
    w.session.set(OPERATION_ACTIVE_KEY, true);
    await catchUpIncRemCache(w.plugin, 'test');
    assert.equal(w.cached().has('rem2'), true);
    w.session.set(OPERATION_ACTIVE_KEY, false);
    await catchUpIncRemCache(w.plugin, 'test');
    assert.equal(w.cached().has('rem2'), false);
  });

  it('drops one Rem on request, and writes nothing when it is not there', async () => {
    const w = makeWorld(50);
    await loadAndPersist(w.plugin);
    w.stats.cacheWrites = 0;
    await dropIncRemFromCache(w.plugin, 'somethingElse');
    assert.equal(w.stats.cacheWrites, 0);
    await dropIncRemFromCache(w.plugin, 'rem1');
    assert.equal(w.cached().has('rem1'), false);
    assert.equal(w.slimIds().includes('rem1'), false);
  });

  // (2026-12-26, from the review of 2026-12-25)
  it('does not fetch the whole list when there is nothing to change', async () => {
    const w = makeWorld(200);
    await loadAndPersist(w.plugin);
    let whole = 0;
    const get = w.plugin.storage.getSession;
    w.plugin.storage.getSession = (k: string) => (k === allIncrementalRemKey && whole++, get(k));
    await catchUpIncRemCache(w.plugin, 'test');
    assert.equal(whole, 0);
  });

  const refuse = () => {
    throw new Error('Plugin Error: RemNote refused');
  };
  const quietly = async (run: () => Promise<void>) => {
    const say = [console.warn, console.error];
    console.warn = console.error = () => undefined;
    try {
      await run();
    } finally {
      [console.warn, console.error] = say;
    }
  };

  it('that failed leaves the next one what was edited by hand', async () => {
    const w = makeWorld(20);
    await loadAndPersist(w.plugin);
    w.rems.get('rem5')!.priority = 3; // the Priority row edited by hand: the Rem's own time stands still …
    markIncRemDirty(w.plugin, 'rem5'); // … but the listener has marked it
    w.rems.get('rem9')!.tagged = false;
    const findOne = w.plugin.rem.findOne;
    w.plugin.rem.findOne = async () => refuse();
    await quietly(() => catchUpIncRemCache(w.plugin, 'refused'));
    w.plugin.rem.findOne = findOne;
    await catchUpIncRemCache(w.plugin, 'the next one');
    assert.equal(w.cached().has('rem9'), false);
    assert.equal(w.cached().get('rem5')!.priority, 3);
  });

  it('… and so does one that could not read just that Rem', async () => {
    const w = makeWorld(20);
    await loadAndPersist(w.plugin);
    w.rems.get('rem5')!.priority = 3;
    markIncRemDirty(w.plugin, 'rem5');
    w.hooks.onSlotRead = refuse;
    await quietly(() => catchUpIncRemCache(w.plugin, 'refused'));
    w.hooks.onSlotRead = undefined;
    await catchUpIncRemCache(w.plugin, 'the next one');
    assert.equal(w.cached().get('rem5')!.priority, 3);
  });

  it('does not bring back a Rem dismissed while it reads', async () => {
    const w = makeWorld(20);
    await loadAndPersist(w.plugin);
    review(w.rems.get('rem5')!, 900, 1, 990); // changed since the load, and due
    let once = true;
    w.hooks.onSlotRead = async (id) => {
      if (id !== 'rem5' || !once) return;
      once = false;
      w.rems.get('rem5')!.tagged = false; // Dismiss, as the plugin does it
      await removeIncrementalRemCache(w.plugin, 'rem5');
    };
    await catchUpIncRemCache(w.plugin, 'test');
    assert.equal(w.cached().has('rem5'), false);
  });

  it('is done again where another frame has written the list back from before it', async () => {
    const w = makeWorld(20);
    await loadAndPersist(w.plugin);
    const before = [w.session.get(allIncrementalRemKey), w.session.get(allIncrementalRemSlimKey)];
    review(w.rems.get('rem5')!, 900, NEXT + 9 * DAY, 2000); // reviewed on the phone
    await catchUpIncRemCache(w.plugin, 'on the clock');
    assert.equal(w.cached().get('rem5')!.nextRepDate, NEXT + 9 * DAY);
    // The answer row read the list before this pass, changed its own item and writes it back now.
    w.session.set(allIncrementalRemKey, before[0]);
    w.session.set(allIncrementalRemSlimKey, before[1]);
    await catchUpIncRemCache(w.plugin, 'on the clock');
    assert.equal(w.cached().get('rem5')!.nextRepDate, NEXT + 9 * DAY);
  });
});

describe('the pass over the list, when something was refused or left out (2026-12-28)', () => {
  const say = [console.warn, console.error];
  beforeEach(() => void (console.warn = console.error = () => undefined));
  afterEach(() => void ([console.warn, console.error] = say));

  it('brings the full list and the slim one together after one of them could not be written', async () => {
    const w = makeWorld(20);
    await loadAndPersist(w.plugin);
    const set = w.plugin.storage.setSession;
    let n = 0;
    w.plugin.storage.setSession = (k: string, v: unknown) => (k === allIncrementalRemKey && ++n === 1 ? Promise.reject(new Error('refused')) : set(k, v));
    w.add('new', { priority: 3 }); // made incremental here: the full list is refused, the slim one is taken
    await updateIncrementalRemCache(w.plugin, { remId: 'new', nextRepDate: NEXT, priority: 3, history: w.rems.get('new')!.history }).catch(() => undefined);
    const reads: number[] = [];
    for (let pass = 0; pass < 4; pass++) {
      w.stats.slotReads = 0;
      await catchUpIncRemCache(w.plugin, 'test');
      reads.push(w.stats.slotReads);
    }
    assert.deepEqual([w.slimIds().includes('new'), w.cached().has('new'), reads[3]], [true, true, 0]);
  });

  it('writes the short list again when it alone was refused: the queue goes by that one (2026-12-30)', async () => {
    const w = makeWorld(20);
    await loadAndPersist(w.plugin);
    const set = w.plugin.storage.setSession;
    let refusals = 1;
    w.plugin.storage.setSession = async (k: string, v: unknown) => {
      if (k === allIncrementalRemSlimKey && refusals-- > 0) throw new Error('Plugin Error: refused');
      return set(k, v);
    };
    await updateIncrementalRemCache(w.plugin, { ...w.cached().get('rem3')!, nextRepDate: NEXT + 9 * DAY });
    const short = (w.session.get(allIncrementalRemSlimKey) as any[]).find((r) => r.remId === 'rem3');
    assert.equal(short.nextRepDate, NEXT + 9 * DAY);
  });

  it('keeps the mark of a Rem that RemNote left out of its list of tagged Rems', async () => {
    const w = makeWorld(20);
    await loadAndPersist(w.plugin);
    takeMarkedSinceCatchUp();
    w.rems.get('rem7')!.priority = 99; // a property row edited by hand
    markIncRemDirty(w.plugin, 'rem7');
    const whole = w.plugin.powerup.getPowerupByCode;
    w.plugin.powerup.getPowerupByCode = async () => {
      const powerup = await whole();
      return { taggedRem: async () => (await powerup.taggedRem()).slice(0, 5) };
    };
    await catchUpIncRemCache(w.plugin, 'test');
    w.plugin.powerup.getPowerupByCode = whole;
    await catchUpIncRemCache(w.plugin, 'test');
    assert.equal(w.cached().get('rem7')!.priority, 99);
  });
});

describe('the warm start, the fork’s two rules', () => {
  it('reads again a review made offline elsewhere before the last start and synced after it', async () => {
    const w = makeWorld(300);
    await loadAndPersist(w.plugin); // syncedAt = now
    // Outside the self-check's sample (every 3rd of 300): it must be found by its value.
    review(w.rems.get('rem100')!, 2000, NEXT + 12 * DAY, Date.now() - DAY);
    await loadAndPersist(w.plugin);
    assert.equal(w.cached().get('rem100')!.nextRepDate, NEXT + 12 * DAY);
  });

  it('works from a copy written before the values were stored', async () => {
    const w = makeWorld(300);
    await loadAndPersist(w.plugin);
    w.local.delete('increm-store-updated-at::kb1');
    review(w.rems.get('rem100')!, 2000, NEXT + 12 * DAY, Date.now() + 1000); // newer than syncedAt: the old rule
    w.stats.slotReads = 0;
    await loadAndPersist(w.plugin);
    assert.equal(w.cached().get('rem100')!.nextRepDate, NEXT + 12 * DAY);
    assert.ok(w.stats.slotReads <= 101 * 5, `read ${w.stats.slotReads} slots`); // still warm
    // And the values are stored now.
    review(w.rems.get('rem101')!, 2000, NEXT + 13 * DAY, 1500);
    await loadAndPersist(w.plugin);
    assert.equal(w.cached().get('rem101')!.nextRepDate, NEXT + 13 * DAY);
  });

  it('does not keep a priority that could not be read when the copy was made', async () => {
    const w = makeWorld(300);
    w.rems.get('rem100')!.priority = null; // the slot has not arrived yet
    await loadAndPersist(w.plugin);
    assert.notEqual(w.cached().get('rem100')!.prioritySource ?? 'slot', 'slot');
    w.rems.get('rem100')!.priority = 23;
    await loadAndPersist(w.plugin);
    assert.equal(w.cached().get('rem100')!.priority, 23);
  });
});
