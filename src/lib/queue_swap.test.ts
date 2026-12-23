/** FORK-ONLY (2026-12-23): what Another draws, and which Rem a queue slot shows (queue_swap.ts). */
import './sdk_test_env';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { QueueSlotSwap } from './consts';

const { orderForAnother, remInSlot, slotOf, newSlotId } = require('./queue_swap') as typeof import('./queue_swap');

const items = (n: number) => Array.from({ length: n }, (_, i) => ({ remId: `r${i}` }));
const ids = (list: { remId: string }[]) => list.map((x) => x.remId);
const options = { inOrder: false, weightK: 2.3026 };

describe('the order Another draws from', () => {
  it('is a new shuffle each time, of everything due', () => {
    const firsts = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const order = orderForAnother(items(20), [], options);
      assert.deepEqual(ids(order).sort(), ids(items(20)).sort());
      firsts.add(order[0].remId);
    }
    assert.ok(firsts.size > 10, `only ${firsts.size} different items came first`);
  });

  it('favours a higher priority', () => {
    let top = 0;
    let bottom = 0;
    for (let i = 0; i < 4000; i++) {
      const place = Number(orderForAnother(items(100), [], options)[0].remId.slice(1));
      if (place < 20) top++;
      if (place >= 80) bottom++;
    }
    assert.ok(top > 3 * bottom, `${top} from the top fifth, ${bottom} from the bottom fifth`);
  });

  it('puts the last few set aside at the end, oldest first, and the older ones back in the shuffle', () => {
    const aside = ['r9', 'r3', 'r8', 'r1', 'r0', 'r5', 'r2'];
    let olderCameEarly = false;
    for (let i = 0; i < 300; i++) {
      const order = ids(orderForAnother(items(12), aside, options));
      assert.deepEqual(order.slice(-5), ['r8', 'r1', 'r0', 'r5', 'r2']);
      if (['r9', 'r3'].includes(order[0])) olderCameEarly = true;
    }
    assert.ok(olderCameEarly);
  });

  /** Another pressed `presses` times in a queue with `n` due: what was on screen. */
  const run = (n: number, presses: number, inOrder = false) => {
    let shown = 'r0';
    let aside: string[] = [];
    const seen = [shown];
    for (let i = 0; i < presses; i++) {
      const next = orderForAnother(items(n).filter((x) => x.remId !== shown), aside, { ...options, inOrder })[0].remId;
      aside = [...aside.filter((id) => id !== next), shown];
      shown = next;
      seen.push(shown);
    }
    return seen;
  };

  it('never brings the one just set aside straight back while there is another', () => {
    for (const n of [3, 4, 6, 12]) {
      const seen = run(n, 300);
      for (let i = 2; i < seen.length; i++) assert.notEqual(seen[i], seen[i - 2], `${n} due`);
      assert.equal(new Set(seen).size, n, 'and shows all of them');
    }
  });

  it('shuffles a small queue anew, not the same round again', () => {
    const seen = run(7, 60);
    const rounds = [0, 1, 2, 3, 4].map((i) => seen.slice(i * 7, i * 7 + 7).join());
    assert.ok(new Set(rounds).size > 1);
  });

  it('goes back and forth between the only two', () => {
    assert.deepEqual(run(2, 4), ['r0', 'r1', 'r0', 'r1', 'r0']);
  });

  it("keeps the document's order in Practice in Order", () => {
    assert.deepEqual(ids(orderForAnother(items(6), ['r1'], { ...options, inOrder: true })), ['r0', 'r2', 'r3', 'r4', 'r5', 'r1']);
  });

  it('goes through the whole document there before it comes round again', () => {
    for (const n of [2, 7, 30]) {
      const round = ids(items(n));
      assert.deepEqual(run(n, 2 * n, true), [...round, ...round, 'r0']);
    }
  });
});

describe('the Rem a queue slot shows', () => {
  const swap: QueueSlotSwap = { nonce: 'n', showRemId: 'b', slots: { 'slot-1': 'b', old: 'c' }, aside: ['a'] };
  const ctx = (ieSlot?: string) => ({ remId: 'a', queueCardData: ieSlot ? { ieSlot } : undefined });

  it('is the one Another put there, in that slot only', () => {
    assert.equal(remInSlot(ctx('slot-1'), swap), 'b');
    assert.equal(remInSlot(ctx('slot-2'), swap), 'a', 'the item set aside, back in a later slot, is itself');
    assert.equal(remInSlot(ctx('slot-1'), null), 'a');
  });

  it('goes by the Rem where RemNote does not hand the number back', () => {
    assert.equal(slotOf(ctx()), 'a');
    assert.equal(remInSlot({ remId: 'old' }, swap), 'c');
  });

  it('numbers every slot differently', () => {
    assert.equal(new Set(Array.from({ length: 500 }, newSlotId)).size, 500);
  });
});
