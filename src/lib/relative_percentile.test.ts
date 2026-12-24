/**
 * The rank behind the "(33%)" of the queue's priority chip (utils.ts): items with the same
 * priority share the middle of their places. Fork-only; run with upstream's tests.
 */
import './sdk_test_env';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateAllPercentiles,
  calculateRelativePercentile,
  calculateRelativePercentileAt,
  countByImportance,
} from './utils';
import { buildUnifiedRanking, unifiedPercentileAt } from './unified_percentile';

type Item = { remId: string; priority: number };
let made = 0;
const many = (count: number, priority: number): Item[] =>
  Array.from({ length: count }, () => ({ remId: `r${made++}`, priority }));

/** The test account on 2026-10-11: 8 items above P5, 1,058 at it, 562 below. */
const account = [...many(8, 2), ...many(1058, 5), ...many(562, 40)];
const p5 = account.filter((x) => x.priority === 5);

/** A repeatable shuffle. */
const shuffled = (items: Item[], seed: number): Item[] => {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    const j = seed % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
};

describe('the rank of an Incremental Rem', () => {
  it('is the middle of the items that share its priority', () => {
    assert.equal(calculateRelativePercentile(account, p5[0].remId), 33);
    assert.deepEqual(countByImportance(account, p5[0].remId), { more: 8, same: 1058, less: 562 });
  });

  it('is the same for every one of them, whatever the order of the list', () => {
    for (const seed of [1, 2, 3]) {
      const list = shuffled(account, seed);
      for (const item of [p5[0], p5[500], p5[1057]]) {
        assert.equal(calculateRelativePercentile(list, item.remId), 33);
      }
    }
  });

  it('is an item’s own place where no other shares its priority', () => {
    const items = [10, 20, 30, 90].map((priority) => ({ remId: `p${priority}`, priority }));
    assert.deepEqual(
      items.map((x) => calculateRelativePercentile(items, x.remId)),
      [25, 50, 75, 100]
    );
  });

  it('is what the colour map gives the priority, so number and colour agree', () => {
    for (const seed of [4, 5, 6]) {
      let x = seed;
      const items = Array.from({ length: 700 }, (_, i) => {
        x = (x * 1103515245 + 12345) % 2147483648;
        return { remId: `s${seed}-${i}`, priority: x % 3 ? x % 12 : x % 101 };
      });
      const ranking = buildUnifiedRanking(items, []);
      for (const item of items) {
        assert.equal(calculateRelativePercentile(items, item.remId), unifiedPercentileAt(ranking, item.priority));
      }
    }
  });

  it('says nothing about an item that is not in the list', () => {
    assert.equal(calculateRelativePercentile(account, 'nobody'), null);
    assert.equal(calculateRelativePercentile([], 'nobody'), null);
    assert.equal(countByImportance(null, 'nobody'), null);
  });

  it('follows the slider of the priority popup', () => {
    // One of the P5 items moved to P2: 9 share P2 now, so the fifth place.
    assert.equal(calculateRelativePercentileAt(account, p5[0].remId, 2), 0.3);
    assert.equal(calculateRelativePercentileAt(account, p5[0].remId, 100), 100);
  });
});

describe('the ranks of a whole list', () => {
  it('are the same middle places, in whole numbers', () => {
    const list = shuffled(account, 7);
    const all = calculateAllPercentiles(list, { sharedTies: true });
    assert.equal(Object.keys(all).length, account.length);
    for (const item of [account[0], p5[0], p5[1057], account[account.length - 1]]) {
      assert.equal(all[item.remId], Math.round(calculateRelativePercentile(list, item.remId)!));
    }
  });

  it('stay upstream’s place by place without the option, for the priority graph', () => {
    const items = many(4, 5);
    assert.deepEqual(Object.values(calculateAllPercentiles(items)), [25, 50, 75, 100]);
    assert.deepEqual(Object.values(calculateAllPercentiles(items, { sharedTies: true })), [63, 63, 63, 63]);
  });
});
