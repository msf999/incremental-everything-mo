/**
 * FORK-ONLY (2026-12-26): what a queue serves and counts from its opening on. The real entry, GetNextCard, prefetch,
 * rescue and Another (register/events.ts, register/callbacks.ts, queue_prefetch.ts, queue_empty_start.ts,
 * queue_swap.ts) run on the stand-in for RemNote in sdk_test_queue.ts, on its own clock.
 */
import { due, makeWorld, pass } from './sdk_test_queue';
import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

const outside = (n: number) => Array.from({ length: n }, (_, i) => due(`out${i}`, 1));
const mine = () => [due('f1', 40), due('f2', 41), due('f3', 42)];
/** A document F of three Rems, whose scope takes `scopeMs` to read. */
const F = (scopeMs: number) => ({ F: { ids: ['f1', 'f2', 'f3'], scopeMs } });

// The modules under test are shared: whatever a case leaves running ends before the next one.
let open: any;
const start = async (o: any) => {
  open = makeWorld({ inclusive: true, ...o });
  open.start();
  await pass(500);
  return open;
};
const done = async (w: any) => {
  w.leave();
  await pass(60_000);
  open = undefined;
};
afterEach(async () => {
  if (open) await done(open);
});
const review = async (w: any) => {
  w.review(w.onScreen);
  w.setCache();
  w.emit('storage:' + w.sessionKeys.allIncrementalRemSlimKey);
  await pass(60);
  w.pop();
};
const untilAnItemIsUp = async (w: any) => {
  while (!w.onScreen) {
    await pass(3000);
    if (!w.onScreen) w.pop();
    await pass(400);
  }
};
/** Opens a queue and goes through it: what came up, and every figure the counter showed. */
const goThrough = async (o: any, url: string, how: any, turns = 10, each = 3000) => {
  const w = await start({ items: [...outside(20), ...mine()], docs: F(200), cardsPerRem: 1, ...o });
  w.open(url, 'F', how);
  const counters = new Set<string>();
  for (let i = 0; i < turns; i++) {
    await pass(each);
    if (w.counter()) counters.add(w.counter());
    w.pop();
  }
  return { shown: [...w.shown], counters: [...counters] };
};
const right = { shown: ['f1', 'f2', 'f3'], counters: ['3 (0)'] };

describe('a document’s queue', () => {
  it('serves and counts its own items', async () => assert.deepEqual(await goThrough({}, '/flashcards/F', {}), right));

  // In RemNote the event that a queue was entered and the answer to "which page is this" arrive within a few ms of
  // each other, in either order; Learn New has an address of its own.
  for (const lag of [4, 20, 60]) {
    for (const enterAt of [0, 10, 200]) {
      it(`Learn New does too: ${lag} ms a call, the enter event ${enterAt} ms after the address changed`, async () =>
        assert.deepEqual(await goThrough({ lag }, '/need_to_learn/exam/F/shuffled', { enterAt }), right));
    }
  }

  it('leaving Learn New for a page ends its visit', async () => {
    const w = await start({ items: mine(), docs: F(200), cardsPerRem: 1 });
    w.open('/need_to_learn/exam/F/shuffled', 'F', {});
    await pass(3000);
    w.leave();
    await pass(3000);
    w.shown.length = 0;
    w.open('/flashcards/F', 'F', {});
    for (let i = 0; i < 8; i++) {
      await pass(3000);
      w.pop();
    }
    assert.deepEqual([...new Set(w.shown)].sort(), ['f1', 'f2', 'f3']);
  });

  for (const scopeMs of [500, 2000, 6000, 25_000]) {
    it(`shows neither figures nor items from outside while its scope is read (${scopeMs / 1000} s)`, async () => {
      const r = await goThrough({ docs: F(scopeMs), cardsPerRem: 6 }, '/flashcards/F', { cards: 200 }, 16, 2500);
      assert.deepEqual([r.counters, r.shown.filter((x) => x.startsWith('out'))], [['3 (0)'], []]);
    });
  }

  for (const [askAt, scopeMs] of [[5, 15_000], [5, 25_000], [5, 45_000], [400, 15_000], [400, 25_000]]) {
    it(`without flashcards leaves the finished screen once its scope is read (${scopeMs / 1000} s, first asked after ${askAt} ms)`, async () => {
      const w = await start({ items: mine(), docs: F(scopeMs) });
      w.open('/flashcards/F', 'F', { cards: 0, askAt });
      await pass(90_000);
      assert.equal(w.onScreen, 'f1');
    });
  }

  for (const enter of [1, 0]) {
    it(`is not taken for the one before it, ${enter ? 'with' : 'without'} its enter event`, async () => {
      const w = await start({ items: [due('a1', 1), due('a2', 2), ...mine()], docs: { A: { ids: ['a1', 'a2'] }, ...F(100) }, cardsPerRem: 1 });
      w.open('/flashcards/A', 'A');
      await pass(4000);
      w.leave();
      await pass(4000);
      w.shown.length = 0;
      w.open('/flashcards/F', 'F', { enter });
      for (let i = 0; i < 10; i++) {
        await pass(3000);
        w.pop();
      }
      assert.deepEqual([w.shown, w.counter()], [['f1', 'f2', 'f3'], '3 (0)']);
    });
  }
});

/** RemNote refuses the next call `what`, once. */
const refuseOnce = (w: any, what: string) => {
  let n = 0;
  w.refuse = (call: string) => call === what && ++n === 1;
};

describe('after one call that RemNote refused (2026-12-28)', () => {
  const say = console.error;
  beforeEach(() => void (console.error = () => undefined));
  afterEach(() => void (console.error = say));

  for (const cards of [50, 0]) {
    it(`a document’s queue ${cards ? '' : 'without flashcards '}has its items and its counter all the same`, async () => {
      const w = await start({ items: [...outside(5), ...mine()], docs: F(200), cardsPerRem: 1 });
      refuseOnce(w, 'allRemInFolderQueue'); // one of the calls that read its scope
      w.open('/flashcards/F', 'F', { cards, enter: 1 });
      for (let i = 0; i < 12; i++) {
        await pass(5000);
        if (cards) w.pop();
      }
      assert.deepEqual([w.shown, w.counter()], [cards ? ['f1', 'f2', 'f3'] : ['f1'], '3 (0)']);
    });
  }

  it('one that keeps refusing is said, for as long as that queue is open', async () => {
    const w = await start({ items: mine(), docs: F(200), cardsPerRem: 1 });
    w.refuse = (call: string) => call === 'allRemInFolderQueue';
    w.open('/flashcards/F', 'F', { enter: 1 });
    await pass(20_000);
    const said = () => (w.session.get(w.sessionKeys.noticesKey) ?? []).map((n: any) => n.title);
    assert.deepEqual(said(), ['No Incremental Rems here']);
    w.refuse = undefined;
    w.open('/w/F', undefined as any, {}); // left, and opened again
    await pass(3000);
    w.open('/flashcards/F', 'F', { enter: 1 });
    await pass(20_000);
    assert.deepEqual([said(), w.counter()], [[], '3 (0)']);
  });

  it('the queue’s keys find the item on the screen, and the ones after it', async () => {
    const w = await start({ items: mine(), docs: F(50), cardsPerRem: 0 });
    w.open('/flashcards/F', 'F', { cards: 10 });
    await untilAnItemIsUp(w);
    refuseOnce(w, 'get ' + w.sessionKeys.currentIncRemKey); // the next item's name
    const found: any[] = [];
    for (let i = 0; i < 2; i++) {
      do { w.pop(); await pass(3000); } while (!w.onScreen);
      void require('./queue_item_on_screen').incRemOnQueueScreen(w.plugin).then((r: any) => found.push([r.remId === w.onScreen, r.settled]));
      await pass(100);
    }
    assert.deepEqual(found, [[true, true], [true, true]]);
  });

  it('Another works again when it was its own request that could not be read', async () => {
    const w = await start({ items: mine(), docs: F(50), cardsPerRem: 0 });
    w.open('/flashcards/F', 'F');
    await untilAnItemIsUp(w);
    refuseOnce(w, 'get ' + w.sessionKeys.queueSwapRequestKey);
    void w.mods.swap.requestAnotherIncRem(w.plugin, w.onScreen);
    await pass(9000);
    let result: any;
    w.mods.swap.requestAnotherIncRem(w.plugin, w.onScreen).then((r: any) => (result = r));
    await pass(9000);
    assert.equal(result?.outcome, 'next'); // of the three RemNote holds the one not shown yet
  });
});

describe('the last item of a queue without flashcards (2026-12-30)', () => {
  // RemNote asks for what follows while the last item is still up, and is told “nothing”.
  const onTheLastOne = async () => {
    const later = { ...due('c', 30), next: 4_000_000_000_000 };
    const w = await start({ items: [due('a', 10), due('b', 20), later], docs: { F: { ids: ['a', 'b', 'c'], scopeMs: 50 } } });
    w.synced.set('randomness_kb', 0);
    w.open('/flashcards/F', 'F', { cards: 0 });
    await pass(30_000);
    w.pop();
    await pass(8000);
    assert.equal(w.onScreen, 'b');
    return w;
  };
  const finish = async (w: any) => { w.items.get(w.onScreen).next = 4_000_000_000_000; w.pop(); await pass(60_000); };

  for (const how of ['Next', 'Another, then Next'])
    it(`one that has become due meanwhile comes up after it (${how})`, async () => {
      const w = await onTheLastOne();
      w.items.get('c').next = 1_700_000_000_000; // made incremental in another window, or synced in
      w.setCache();
      w.emit('storage:' + w.sessionKeys.allIncrementalRemSlimKey);
      await pass(3000);
      if (how !== 'Next') { void w.mods.swap.requestAnotherIncRem(w.plugin, w.onScreen); await pass(3000); }
      const before = w.onScreen;
      await finish(w);
      assert.deepEqual([before, w.onScreen], how === 'Next' ? ['b', 'c'] : ['c', 'b']);
    });

  it('with nothing more due, the queue ends, and is left alone', async () => {
    const w = await onTheLastOne();
    const from = w.log.length;
    await finish(w);
    await pass(10 * 60_000);
    assert.equal(w.onScreen, undefined);
    assert.equal(w.log.slice(from).filter((l: string) => /SCREEN finished/.test(l)).length, 1, 'RemNote’s finished screen, once');
  });
});

describe('two queues, one right after the other (2026-12-28)', () => {
  for (const between of [300, 700, 1400, 1700]) {
    it(`the second one holds its own items when RemNote announces neither (${between} ms between them)`, async () => {
      const w = await start({ items: [due('a1', 1), due('a2', 2), ...mine()], docs: { A: { ids: ['a1', 'a2'] }, ...F(50) }, cardsPerRem: 1 });
      w.open('/flashcards/A', 'A', { enter: 0 });
      await pass(between);
      w.open('/flashcards/F', 'F', { enter: 0 });
      for (let i = 0; i < 12; i++) {
        await pass(3000);
        w.pop();
      }
      assert.deepEqual([w.shown.filter((id: string) => id.startsWith('a')), w.counter()], [[], '3 (0)']);
    });
  }

  it('a queue at an address the plugin does not know, entered by its event, is not ended again', async () =>
    assert.deepEqual(await goThrough({ lag: 20 }, '/some_new_queue/F', { enterAt: 5 }), right));
});

describe('a queue that has been left', () => {
  it('does not empty the one entered since, with what its exit still does', async () => {
    const w = await start({ lag: 10, items: mine(), docs: F(50) });
    w.open('/flashcards/F', 'F', { cards: 5 });
    await pass(8000);
    w.leave(true);
    await pass(60);
    w.open('/flashcards', undefined, { cards: 0 });
    await pass(60_000);
    assert.equal(w.onScreen, 'f1');
  });

  it('gets no counter any more', async () => {
    const late: number[] = [];
    for (let at = 20; at < 400; at += 5) {
      const w = await start({ lag: 10, items: mine(), docs: F(50) });
      w.open('/flashcards', undefined);
      await pass(at);
      w.leave();
      await pass(3000);
      if (w.counter()) late.push(at);
      await pass(60_000);
    }
    assert.deepEqual(late, []);
  });
});

describe('Another', () => {
  it('drawn for an item that has left the screen meanwhile, the new one is offered later all the same', async () => {
    const ids = ['r0', 'r1', 'r2', 'r3', 'r4'];
    const lost: string[] = [];
    for (let at = 10; at <= 400; at += 30) {
      const w = await start({ lag: 10, items: ids.map((id, i) => due(id, i)), docs: { D: { ids } }, cardsPerRem: 0 });
      w.open('/flashcards/D', 'D', { cards: 30 });
      await untilAnItemIsUp(w);
      void w.mods.swap.requestAnotherIncRem(w.plugin, w.onScreen);
      await pass(at);
      w.pop(); // RemNote's own →: a flashcard or the next item comes up
      for (let i = 0; i < 25; i++) {
        await pass(3000);
        if (w.onScreen) await review(w);
        else w.pop();
      }
      for (const id of ids) if (!w.shown.includes(id)) lost.push(`${id} (→ ${at} ms after Another)`);
      await done(w);
    }
    assert.deepEqual(lost, []);
  });

  // (2026-12-30, owner request: "using the priority settings and mixing we have established")
  for (const [mixing, how] of [[0, 'nothing mixed'], [0.2, 'a fifth mixed'], [1, 'all mixed']] as [number, string][]) {
    it(`goes down the priorities as the Sorting Criteria say (${how}), and brings none back before the last`, async () => {
      const ids = Array.from({ length: 12 }, (_, i) => `r${String(i).padStart(2, '0')}`);
      // The document has them the other way round.
      const w = await start({ lag: 4, items: ids.map((id, i) => due(id, 10 + i)).reverse(), docs: { D: { ids: [...ids].reverse() } }, cardsPerRem: 0 });
      void w.plugin.storage.setSynced('randomness_kb', mixing);
      await pass(50);
      w.open('/flashcards/D', 'D', { cards: 30 });
      await untilAnItemIsUp(w);
      const seen = [w.onScreen];
      for (let i = 0; i < 11; i++) {
        void w.mods.swap.requestAnotherIncRem(w.plugin, w.onScreen);
        await pass(2500);
        seen.push(w.onScreen);
      }
      // RemNote holds one item for its next slot: that one cannot come here.
      const held = ids.filter((id) => !seen.slice(0, 11).includes(id));
      assert.deepEqual([held.length, new Set(seen.slice(0, 11)).size], [1, 11], seen.join(' '));
      const byPriority = ids.filter((id) => id !== held[0]);
      if (mixing === 0) assert.deepEqual(seen.slice(0, 11), byPriority);
      const drawn = seen.slice(1, 11); // by Another; the first one is the queue's
      if (mixing === 1) assert.notDeepEqual(drawn, [...drawn].sort());
    });
  }

  it('what it set aside comes back after a restart of the plugin as well', async () => {
    const w = await start({ items: mine(), docs: F(50), cardsPerRem: 3 });
    w.open('/flashcards/F', 'F', { cards: 60 });
    await untilAnItemIsUp(w);
    const aside = w.onScreen;
    void w.mods.swap.requestAnotherIncRem(w.plugin, aside);
    await pass(3000);
    await review(w);
    await pass(3000);
    w.restart();
    await pass(3000);
    w.shown.length = 0;
    for (let i = 0; i < 25; i++) {
      if (w.onScreen) await review(w);
      else w.pop();
      await pass(3000);
    }
    assert.ok(w.shown.includes(aside), `${aside} was set aside; shown after the restart: ${w.shown}`);
  });

  // (2026-12-30, owner request) The one RemNote holds for its next slot was never drawn, and with three items Another went to
  // and fro between the other two.
  for (const cards of [0, 40])
    for (const n of [3, 4, 5])
      it(`shows each of ${n} once in every round (${cards} flashcards)`, async () => {
        const ids = Array.from({ length: n }, (_, i) => `f${i}`);
        const w = await start({ items: ids.map((id, i) => due(id, 10 * i)), docs: { F: { ids, scopeMs: 50 } }, cardsPerRem: cards ? 6 : 0 });
        w.synced.set('randomness_kb', 0);
        w.open('/flashcards/F', 'F', { cards });
        await untilAnItemIsUp(w);
        const seen = [w.onScreen];
        for (let i = 1; i < 3 * n; i++) {
          void w.mods.swap.requestAnotherIncRem(w.plugin, w.onScreen);
          await pass(3000);
          seen.push(w.onScreen);
        }
        for (let from = 0; from < 3 * n; from += n) assert.equal(new Set(seen.slice(from, from + n)).size, n, `${seen}`);
      });

  it('and after a restart of the plugin it leaves out none that is still due', async () => {
    // A folder with flashcards: a, Another: b, Skip; some cards later c, the last item RemNote was handed.
    const ids = 'abcdef'.split('');
    const w = await start({ items: ids.map((id, i) => due(id, 10 * i)), docs: { F: { ids, scopeMs: 50 } }, cardsPerRem: 6 });
    w.synced.set('randomness_kb', 0);
    const another = async () => { void w.mods.swap.requestAnotherIncRem(w.plugin, w.onScreen); await pass(3000); return w.onScreen; };
    w.open('/flashcards/F', 'F', { cards: 400 });
    await untilAnItemIsUp(w);
    await another();
    w.pop();
    await pass(3000);
    await untilAnItemIsUp(w);
    for (let i = 0; i < 4; i++) await another(); // all have been shown, and a new round has begun
    w.restart();
    await pass(5000);
    const after = new Set<string>();
    for (let i = 0; i < 10; i++) after.add(await another());
    assert.deepEqual([...after].sort(), ['a', 'c', 'd', 'e', 'f']); // b was skipped
  });

  it('nor does it draw, after a restart, the one RemNote holds', async () => {
    const ids = ['f1', 'f2', 'f3', 'f4', 'f5'];
    const w = await start({ items: ids.map((id, i) => due(id, 40 + i)), docs: { F: { ids, scopeMs: 50 } }, cardsPerRem: 0 });
    w.synced.set('randomness_kb', 0);
    const another = async () => { let r: any; void w.mods.swap.requestAnotherIncRem(w.plugin, w.onScreen).then((x: any) => (r = x)); await pass(3000); return r?.outcome; };
    w.open('/flashcards/F', 'F', { cards: 400 });
    await untilAnItemIsUp(w);
    for (let i = 0; i < 2; i++) await another();
    for (let i = 0; i < 6 && !(w.pending && (w.session.get('queue-slot-swap')?.aside ?? []).includes(w.pending.remId)); i++) {
      w.pop();
      await pass(3000);
      await untilAnItemIsUp(w);
    }
    const holds = w.pending?.remId;
    assert.ok(holds, 'RemNote holds one that was set aside');
    w.restart();
    await pass(5000);
    for (let i = 0; i < 3; i++) {
      const outcome = await another();
      if (outcome === 'swapped') assert.notEqual(w.onScreen, holds, 'drawn in this slot, and held for the next one');
      if (w.pending?.remId !== holds) break; // it has come
    }
  });

  it('works again after one call that RemNote refused', async () => {
    process.on('unhandledRejection', () => {}); // the SDK's tracker lets it go as well
    const w = await start({ items: mine(), docs: F(50), cardsPerRem: 0 });
    w.open('/flashcards/F', 'F');
    await untilAnItemIsUp(w);
    const get = w.plugin.storage.getSynced;
    const say = console.error;
    console.error = () => undefined;
    w.plugin.storage.getSynced = async () => {
      throw new Error('Plugin Error: refused');
    };
    void w.mods.swap.requestAnotherIncRem(w.plugin, w.onScreen);
    await pass(200);
    w.plugin.storage.getSynced = get;
    await pass(9000);
    console.error = say;
    let result: any;
    w.mods.swap.requestAnotherIncRem(w.plugin, w.onScreen).then((r: any) => (result = r));
    await pass(9000);
    assert.equal(result?.outcome, 'swapped');
  });
});
