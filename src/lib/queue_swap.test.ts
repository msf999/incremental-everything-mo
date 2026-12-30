/** FORK-ONLY (2026-12-23): what Another draws, and which Rem a queue slot shows (queue_swap.ts). */
import './sdk_test_env';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { QueueSlotSwap } from './consts';

const { orderForAnother, asideAfter, movesOnToHeld, remInSlot, slotOf, newSlotId } = require('./queue_swap') as typeof import('./queue_swap');

const items = (n: number) => Array.from({ length: n }, (_, i) => ({ remId: `r${i}` }));
const ids = (list: { remId: string }[]) => list.map((x) => x.remId);
/** The owner's Sorting Criteria: a fifth of the list is mixed. */
const options = { inOrder: false, randomness: 0.2, weightK: 2.3026 };
const all = { ...options, randomness: 1 };
const none = { ...options, randomness: 0 };

describe('the order Another draws from', () => {
  it('is a new list each time, of everything due', () => {
    const firsts = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const order = orderForAnother(items(20), [], all);
      assert.deepEqual(ids(order).sort(), ids(items(20)).sort());
      firsts.add(order[0].remId);
    }
    assert.ok(firsts.size > 10, `only ${firsts.size} different items came first`);
  });

  // (2026-12-30, owner request) Until then all of it was mixed, whatever the Sorting Criteria said.
  it('mixes as much as the Sorting Criteria say: the most important one comes first four times in five', () => {
    let first = 0;
    const others = new Set<string>();
    for (let i = 0; i < 4000; i++) {
      const id = orderForAnother(items(100), [], options)[0].remId;
      if (id === 'r0') first++;
      else others.add(id);
    }
    assert.ok(first > 3100 && first < 3500, `${first} of 4000`);
    assert.ok(others.size > 40, `and else one of ${others.size}`);
    assert.deepEqual(ids(orderForAnother(items(100), [], none)), ids(items(100)), 'nothing mixed: by priority');
  });

  it('favours a higher priority also among those it mixes', () => {
    let top = 0;
    let bottom = 0;
    for (let i = 0; i < 4000; i++) {
      const place = Number(orderForAnother(items(100), [], all)[0].remId.slice(1));
      if (place < 20) top++;
      if (place >= 80) bottom++;
    }
    assert.ok(top > 3 * bottom, `${top} from the top fifth, ${bottom} from the bottom fifth`);
  });

  it('puts what was set aside at the end, all of it, oldest first', () => {
    const aside = ['r9', 'r3', 'r8', 'gone', 'r1', 'r0', 'r5', 'r2'];
    for (let i = 0; i < 100; i++) {
      assert.deepEqual(ids(orderForAnother(items(12), aside, options)).slice(-7), ['r9', 'r3', 'r8', 'r1', 'r0', 'r5', 'r2']);
    }
  });

  /** Another pressed `presses` times in a queue with `n` due: what was on screen. */
  const run = (n: number, presses: number, over: Partial<typeof options> = {}) => {
    const how = { ...options, ...over };
    let shown = 'r0';
    let aside: string[] = [];
    let roundEnd: string | null = null;
    const seen = [shown];
    for (let i = 0; i < presses; i++) {
      const next = orderForAnother(items(n).filter((x) => x.remId !== shown), aside, how)[0].remId;
      ({ aside, roundEnd } = asideAfter(aside, shown, next, how.inOrder, roundEnd));
      shown = next;
      seen.push(shown);
    }
    return seen;
  };

  it('shows every item once before one comes back', () => {
    for (const randomness of [0, 0.2, 1]) {
      for (const n of [3, 7, 40]) assert.equal(new Set(run(n, n - 1, { randomness })).size, n, `${n} due, randomness ${randomness}`);
    }
  });

  it('… and so in every round that follows', () => {
    for (const randomness of [0, 0.2, 1]) {
      for (const n of [2, 3, 4, 7, 12]) {
        const seen = run(n, 6 * n, { randomness });
        for (let i = 0; i < 6; i++) assert.equal(new Set(seen.slice(i * n, i * n + n)).size, n, `${n} due, randomness ${randomness}, round ${i + 1}: ${seen}`);
      }
    }
  });

  it('goes down the priorities, with a surprise here and there', () => {
    const places = run(1000, 100).map((id) => Number(id.slice(1)));
    const near = places.filter((place) => place < 120).length;
    assert.ok(near > 65 && near < 101, `${near} of 101 from the top`);
    assert.ok(places.some((place) => place > 200), 'and one from further down');
  });

  it('never brings the one just set aside straight back while there is another, and leaves none out', () => {
    for (const randomness of [0, 0.2, 1]) {
      for (const n of [3, 4, 6, 12]) {
        const seen = run(n, 600, { randomness });
        for (let i = 2; i < seen.length; i++) assert.notEqual(seen[i], seen[i - 2], `${n} due`);
        const times = ids(items(n)).map((id) => seen.filter((x) => x === id).length);
        assert.ok(Math.min(...times) > 600 / n / 3, `${n} due, randomness ${randomness}: ${times}`);
      }
    }
  });

  it('makes the list anew for the next round, not the same round again', () => {
    const seen = run(7, 60, { randomness: 1 });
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
      assert.deepEqual(run(n, 4 * n, { inOrder: true }), [...round, ...round, ...round, ...round, 'r0']);
    }
  });
});

describe('the one RemNote holds for its next slot (2026-12-30)', () => {
  const comes = (held: string | null, drawn: string | null, aside: string[]) => movesOnToHeld(held, drawn, aside);
  it('is left to come by itself while there are others not shown yet', () => assert.equal(comes('h', 'new', ['a', 'b']), false));
  it('comes before what was set aside', () => assert.equal(comes('h', 'a', ['a', 'b']), true));
  it('comes in its turn when it was set aside itself', () => {
    assert.equal(comes('a', 'b', ['a', 'b']), true);
    assert.equal(comes('b', 'a', ['a', 'b']), false);
  });
  it('comes when there is nothing else, and nothing comes when it holds none', () => {
    assert.deepEqual([comes('h', null, []), comes(null, 'a', ['a']), comes(null, null, [])], [true, false, false]);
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
