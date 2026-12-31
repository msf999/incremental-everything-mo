/**
 * FORK-ONLY (2026-12-31, the fourth review's J8, J20, J23 and J33): a queue without flashcards does not end while Incremental
 * Rems are due, and what Another shows and says at its end. On the small queue of sdk_test_queue.ts.
 */
import { due, makeWorld, pass } from './sdk_test_queue';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

const FAR = 4_000_000_000_000;
const ids = ['a', 'b', 'c', 'd', 'e'];
let open: any;
const start = async (over: any = {}) => {
  open = makeWorld({ inclusive: true, items: ids.map((id, i) => due(id, 10 * i)), docs: { D: { ids, scopeMs: 50 } }, ...over });
  open.synced.set('randomness_kb', 0);
  open.start();
  await pass(500);
  return open;
};
afterEach(async () => { if (open) { open.leave(); await pass(60_000); open = undefined; } });
const refresh = (w: any) => { w.setCache(); w.emit('storage:' + w.sessionKeys.allIncrementalRemSlimKey); };
const next = async (w: any) => { w.items.get(w.onScreen).next = FAR; refresh(w); await pass(150); w.pop(); };
/** Next on every item, until the finished screen stays. */
const toTheEnd = async (w: any) => {
  const seen: string[] = [];
  for (let i = 0; i < 12; i++) {
    if (w.onScreen) { seen.push(w.onScreen); await next(w); }
    else if (w.screen) w.pop(); // a flashcard
    else break;
    await pass(30_000);
  }
  return seen;
};
const toAnItem = async (w: any) => { for (let i = 0; i < 20 && !w.onScreen; i++) { await pass(3000); if (!w.onScreen && w.screen) w.pop(); await pass(500); } };
const another = async (w: any) => { let r: any; void w.mods.swap.requestAnotherIncRem(w.plugin, w.onScreen).then((x: any) => (r = x)); await pass(3000); return r?.outcome; };

describe('a queue without flashcards', () => {
  for (const mode of ['normal', 'practice-all', 'in-order'])
    for (const loadMs of [100, 7000])
      it(`goes on after a restart of the plugin (${mode}; the list is there after ${loadMs} ms, Next after 3 s)`, async () => {
        const w = await start();
        w.open('/flashcards/D', 'D', { cards: 0, mode });
        await pass(30_000);
        assert.equal(w.onScreen, 'a');
        w.session.set('inc_rem_cache_fully_loaded', false);
        w.restart();
        setTimeout(() => refresh(w), loadMs);
        await pass(3000);
        assert.deepEqual(await toTheEnd(w), ids, `the counter at the end: ${w.counter()}`);
      });
  for (const before of [50, 500, 1500, 3000])
    it(`goes on with one that has become due ${before} ms before its last item is done`, async () => {
      const w = await start({ items: [due('a', 10), due('b', 20), { ...due('c', 30), next: FAR }] });
      w.open('/flashcards/D', 'D', { cards: 0 });
      await pass(30_000);
      await next(w);
      await pass(8000);
      assert.equal(w.onScreen, 'b');
      w.items.get('c').next = 1_700_000_000_000;
      refresh(w);
      await pass(before);
      w.items.get('b').next = FAR;
      refresh(w);
      await pass(20);
      w.pop();
      await pass(10 * 60_000);
      assert.equal(w.onScreen, 'c', `RemNote’s finished screen; the counter: ${w.counter()}`);
    });
});

describe('a queue with one flashcard, which RemNote does not count while it is on the screen', () => {
  for (const sub of ['D', undefined])
    it(`goes on with the Incremental Rems after it (${sub ? 'a document' : 'the whole knowledge base'})`, async () => {
      const w = await start({ inclusive: false });
      w.open(sub ? '/flashcards/D' : '/flashcards', sub, { cards: 1 });
      await pass(8000);
      assert.deepEqual(await toTheEnd(w), ids, `the counter at the end: ${w.counter()}`);
    });
});

describe('Another', () => {
  for (const cards of [0, 50])
    it(`goes through a Practice in Order in the order of the document, round and round (${cards} flashcards)`, async () => {
      const w = await start({ items: ids.map((id, i) => due(id, 50 - i)), cardsPerRem: 1 });
      w.open('/flashcards/D', 'D', { cards, mode: 'in-order' });
      await toAnItem(w);
      const seen = [w.onScreen];
      for (let i = 0; i < 10; i++) { await another(w); seen.push(w.onScreen); }
      assert.equal(seen.join(' '), 'a b c d e a b c d e a');
    });
  it('with nothing left to show does not say that this is the only one due: the others were skipped', async () => {
    const w = await start();
    w.open('/flashcards/D', 'D', { cards: 0 });
    await toAnItem(w);
    for (let i = 0; i < 4; i++) { w.pop(); await pass(4000); }
    assert.equal(await another(w), 'none');
    assert.doesNotMatch(w.mods.swap.NO_OTHER_ITEM_MESSAGE, /only Incremental Rem due/);
    assert.match(w.counter(), /^5 /);
  });
});
