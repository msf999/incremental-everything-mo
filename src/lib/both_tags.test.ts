/**
 * FORK-ONLY (2026-12-30, the third review's H1 to H3 and H9 to H11, and what its check found): a dismissal taken back by one
 * Cmd+Z, a Rem that carries both tags all the same, and tags put on and taken off by hand in quick succession. Nothing made
 * on such a Rem is lost, and what it had comes back (dismissed/index.ts, register/events.ts, incremental_rem/review_jobs.ts).
 */
import { DAY, slot, world } from './sdk_test_kept';
import { pause } from './sdk_test_fakes';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  allIncrementalRemKey, dismissedHistorySlotCode, dismissedPowerupCode, powerupCode, prioritySlotCode, repHistorySlotCode,
  rotationSlotCode,
} from './consts';
const { initIncrementalRem, getIncrementalRemFromRem, handleNextRepetitionClick } = require('./incremental_rem') as typeof import('./incremental_rem');
const { runReviewJob } = require('./incremental_rem/review_jobs') as typeof import('./incremental_rem/review_jobs');
const { forgetHandTagged } = require('./hand_tagged') as typeof import('./hand_tagged');
const { takeUpDismissedHistory } = require('./dismissed') as typeof import('./dismissed');

const D = slot(dismissedPowerupCode, dismissedHistorySlotCode), I = slot(powerupCode, repHistorySlotCode);
const P = slot(powerupCode, prioritySlotCode), R = slot(powerupCode, rotationSlotCode);
const entries = (w: any, k: string): any[] => JSON.parse(w.rems.r.values[k]?.[0] ?? '[]');
/** All that the Rem has kept, under either tag. */
const all = (w: any) => [...entries(w, D), ...entries(w, I)];
const tags = (w: any) => [...w.rems.r.tags].sort().join('+');
const T0 = Date.now();
const old = { date: T0 - 9 * DAY, scheduled: T0 - 9 * DAY, interval: 9, reviewTimeSeconds: 77 };
/** Both tags: dismissed `ago` ms ago, with the review that ended with it, and its Incremental tag stayed on. */
const both = (ago: number, since: any[] = []) => {
  const w = world({ history: [old, ...since] });
  const ended = { date: T0 - ago - 5, scheduled: T0, eventType: 'rep', reviewTimeSeconds: 10 };
  const mark = { date: T0 - ago, scheduled: T0 - ago, eventType: 'dismissed', rotation: 'every 3 months', priority: 100 };
  w.rems.r.tags.add(dismissedPowerupCode);
  w.rems.r.values[D] = [JSON.stringify([old, ended, mark])];
  return w;
};
const next = async (w: any) => assert.equal(await handleNextRepetitionClick(w.plugin, (await getIncrementalRemFromRem(w.plugin, w.rem()))!), true);
const byNext = (w: any) => all(w).filter((e) => !e.eventType && e.date >= T0 - 1000).length;
const untag = async (w: any) => {
  await w.rem().removePowerup(powerupCode);
  await w.changed();
};
/** The tag typed or pasted: it, and nothing else. `settle`: until it has been filled in. */
const type = async (w: any, settle = 1900) => {
  w.rems.r.tags.add(powerupCode);
  await w.changed();
  await pause(settle);
  w.session.set('plugin_operation_active', false);
};

describe('a Rem with both tags', () => {
  for (const [ago, name] of [[2 * 60_000, 'two minutes'], [12 * 60_000, 'twelve minutes']] as const) {
    it(`keeps a review by Next, ${name} after the dismissal, when it is dismissed in the editor`, async () => {
      const w = both(ago);
      await next(w);
      assert.equal(byNext(w), 1);
      await w.dismiss();
      assert.deepEqual([tags(w), byNext(w)], [dismissedPowerupCode, 1]);
    });
    it(`… when it is dismissed in the queue, with a review of its own`, async () => {
      const w = both(ago);
      await next(w);
      await pause(3);
      await w.dismiss({ reviewTimeSeconds: 5 });
      assert.deepEqual([tags(w), byNext(w)], [dismissedPowerupCode, 1]);
    });
    it(`… and when its tag is taken off by hand`, async () => {
      const w = both(ago);
      await next(w);
      await w.listen();
      await untag(w);
      await pause(1400);
      assert.deepEqual([tags(w), byNext(w)], [dismissedPowerupCode, 1]);
    });
  }

  it('keeps the Rotation and the priority it has got since', async () => {
    const w = both(2 * 60_000);
    w.rems.r.values[R] = ['sunday'];
    w.rems.r.values[P] = ['7'];
    await w.dismiss();
    assert.deepEqual(await w.revive(), ['7', 'sunday']);
  });

  it('keeps the dismissal once when it was only pressed again', async () => {
    const w = both(60_000);
    await w.dismiss({ reviewTimeSeconds: 2 });
    assert.deepEqual([tags(w), entries(w, D).filter((e) => e.eventType === 'dismissed').length], [dismissedPowerupCode, 1]);
  });

  it('keeps a reschedule with its reason, and the priority and the Rotation of today, when its tag is taken off by hand', async () => {
    const w = both(3 * DAY, [{ date: T0 - DAY, scheduled: T0, eventType: 'rescheduledInEditor', interval: 5, priority: 7, notes: 'a reason' }]);
    w.rems.r.values[P] = ['7'];
    w.rems.r.values[R] = ['every 2 weeks'];
    await w.listen();
    await untag(w);
    await pause(1400);
    assert.deepEqual([all(w).some((e) => e.notes === 'a reason'), ...(await w.revive())], [true, '7', 'every 2 weeks']);
  });
});

describe('#Incremental typed by hand', () => {
  /** An ordinary Rem, typed on once: it has its parent's priority and Rotation then, and gets others. */
  const typedOnce = async () => {
    forgetHandTagged('r');
    const w = world();
    w.rems.r.tags.clear();
    w.rems.r.values = {};
    await w.listen();
    await type(w);
    assert.deepEqual([w.rems.r.values[P]?.[0], w.rems.r.values[R]?.[0]], ['23', 'every 2 weeks'], 'the first time');
    w.rems.r.values[P] = ['77'];
    w.rems.r.values[R] = ['every 3 months'];
    return w;
  };

  it('twice in one session, with a dismissal between: filled in the second time as well', async () => {
    const w = await typedOnce();
    await w.dismiss();
    await type(w);
    assert.deepEqual([tags(w), w.rems.r.values[P]?.[0], w.rems.r.values[R]?.[0]], [powerupCode, '77', 'every 3 months']);
  });

  it('… and a review made after it is kept at the next dismissal', async () => {
    const w = await typedOnce();
    await w.dismiss();
    await type(w);
    await next(w);
    await w.dismiss();
    assert.deepEqual([byNext(w), tags(w)], [1, dismissedPowerupCode]);
  });

  it('right after it was taken off by hand: it has its reviews, its priority and its Rotation', async () => {
    forgetHandTagged('r');
    const w = world({ history: [old] });
    await w.listen();
    await w.rem().removePowerup(powerupCode);
    void w.changed();
    await pause(200);
    await type(w, 3200);
    assert.deepEqual([tags(w), w.rems.r.values[P]?.[0], w.rems.r.values[R]?.[0], all(w).some((e) => e.date === old.date)], [powerupCode, '100', 'every 3 months', true]);
  });

  it('and the filling-in undone: it stays away, and is no date changed by hand', async () => {
    const w = await typedOnce();
    // Undo takes back the plugin's writes one by one, and leaves the tag that was typed.
    w.rems.r.values = {};
    await w.changed();
    await pause(3200);
    assert.deepEqual([tags(w), w.rems.r.values], [powerupCode, {}]);
  });
});

describe('the tag taken off by hand, and Opt+X within the second', () => {
  it('has its reviews, its priority and its Rotation', async () => {
    const w = world({ history: [old] });
    await w.listen();
    await w.rem().removePowerup(powerupCode);
    void w.changed();
    await pause(500);
    const has = await w.revive();
    w.session.set('plugin_operation_active', false);
    void w.changed();
    await pause(1500);
    assert.deepEqual([...has, all(w).some((e) => e.date === old.date)], ['100', 'every 3 months', true]);
  });
});

describe('a dismissal', () => {
  /** The plugin with `transaction` as RemNote has it: it calls the code back, and answers when that has ended. */
  const withTransactions = (w: any) => {
    const seen = { open: false, writes: [] as string[] };
    w.plugin.app.transaction = async (code: () => Promise<unknown>) => {
      seen.open = true;
      await code();
      seen.open = false;
    };
    const plain = w.plugin.rem.findOne;
    w.plugin.rem.findOne = async (id: string) => {
      const r = await plain(id);
      if (r?._id !== 'r') return r;
      return { ...r, ...Object.fromEntries(['addPowerup', 'removePowerup', 'setPowerupProperty'].map((k) => [k, async (...a: any[]) => {
        seen.writes.push(`${seen.open ? 'inside' : 'OUTSIDE'} ${k} ${a[0]}`);
        return r[k](...a);
      }])) };
    };
    const local = new Map<string, any>();
    w.plugin.storage.setSynced = async (k: string) => void seen.writes.push(`${seen.open ? 'inside' : 'OUTSIDE'} setSynced ${k}`);
    w.plugin.storage.getLocal = async (k: string) => local.get(k);
    w.plugin.storage.setLocal = async (k: string, v: any) => (local.set(k, v), void seen.writes.push(`${seen.open ? 'inside' : 'OUTSIDE'} setLocal ${k}`));
    return seen;
  };

  // Synced and local storage too: the sidebar's list, written after the rest, took the first Cmd+Z, with nothing to see. So did
  // the mark that the Rem has changed, which is not stored for this any more: the Rem's own time of change tells it.
  it('is one step for RemNote’s undo: all that it writes, and what the change listener adds', async () => {
    const w = world({ history: [old] });
    await w.listen();
    const seen = withTransactions(w);
    await w.dismiss();
    await w.changed();
    await pause(300);
    assert.equal(tags(w), dismissedPowerupCode);
    assert.ok(seen.writes.length >= 5 && /setSynced/.test(`${seen.writes}`) && !/setLocal/.test(`${seen.writes}`), `${seen.writes}`);
    assert.deepEqual(seen.writes.filter((x) => x.startsWith('OUTSIDE')), []);
  });

  it('taken back by one undo: on the plugin’s list again at once, as it was', async () => {
    const w = world({ history: [old] });
    await w.listen();
    const was = structuredClone(w.rems.r.values);
    await w.dismiss();
    assert.equal(w.session.get(allIncrementalRemKey).some((r: any) => r.remId === 'r'), false);
    w.rems.r.tags = new Set([powerupCode]);
    w.rems.r.values = was;
    await w.changed();
    await pause(1400);
    const listed = w.session.get(allIncrementalRemKey).find((r: any) => r.remId === 'r');
    assert.deepEqual([listed?.priority, listed?.rotation, listed?.history.length], [100, 'every 3 months', 1]);
    // … so that nothing is lost when the tag is taken off by hand after all.
    await untag(w);
    await pause(1400);
    assert.deepEqual([tags(w), all(w).some((e) => e.date === old.date)], [dismissedPowerupCode, true]);
  });

  it('keeps the Rotation whichever question RemNote refuses once', async () => {
    const lost: number[] = [];
    for (let nth = 1; nth <= 8; nth++) {
      const w = world({ history: [old] });
      let n = 0;
      const plain = w.plugin.rem.findOne;
      w.plugin.rem.findOne = async (id: string) => {
        const r = await plain(id);
        return id !== 'r' ? r : { ...r, hasPowerup: async (c: string) => { if (++n === nth) throw new Error('refused'); return r.hasPowerup(c); } };
      };
      const done = await w.dismiss().then(() => true, () => false);
      if (done && n >= nth && w.mark()?.rotation !== 'every 3 months') lost.push(nth);
    }
    assert.deepEqual(lost, []);
  });

  it('is carried out also when RemNote refuses once to take the tag off', async () => {
    const w = world({ history: [old] });
    const plain = w.plugin.rem.findOne;
    let n = 0;
    w.plugin.rem.findOne = async (id: string) => {
      const r = await plain(id);
      return id !== 'r' ? r : { ...r, removePowerup: async (c: string) => { if (++n === 1) throw new Error('refused'); return r.removePowerup(c); } };
    };
    await w.dismiss();
    assert.deepEqual([tags(w), n], [dismissedPowerupCode, 2]);
  });

  it('and the Dismissed tag is not let go of while it holds the only copy', async () => {
    const w = world({ dismissed: [old] });
    const { letGo } = await takeUpDismissedHistory(w.plugin, w.rem());
    await letGo(); // a dismissal has taken the Incremental tag off again
    assert.equal(tags(w), dismissedPowerupCode);
    w.rems.r.tags.add(powerupCode);
    await letGo();
    assert.equal(tags(w), powerupCode);
  });

  // The second press comes while the first is being written: at every moment of it.
  for (const [first, ms] of [['dismissed', 8], ['dismissed', 25], ['made incremental', 8], ['made incremental', 25]] as [string, number][])
    it(`and Opt+X twice in a row, ${first} first: never without a history (${ms} ms a call)`, async () => {
      const lost: number[] = [];
      await Promise.all(Array.from({ length: 40 }, async (_, i) => {
        const at = i * ms;
        const w = world(first === 'dismissed' ? { history: [old] } : { dismissed: [old, { date: old.date + 1, scheduled: old.date, eventType: 'dismissed' }] });
        const plain = w.plugin.rem.findOne;
        const slow = (r: any): any => (r?._id !== 'r' ? r : { ...r, ...Object.fromEntries(
          ['hasPowerup', 'addPowerup', 'removePowerup', 'getPowerupProperty', 'getPowerupPropertyAsRichText', 'setPowerupProperty'].map((k) => [k, async (...a: any[]) => {
            await pause(ms / 2);
            const v = await r[k](...a);
            await pause(ms / 2);
            return v;
          }])) });
        w.plugin.rem.findOne = async (id: string) => (await pause(ms), slow(await plain(id)));
        const dismissing = () => runReviewJob(w.plugin, { id: `d${i}`, kind: 'dismiss', remId: 'r', confirmedAt: Date.now() } as any, new Map());
        const making = () => initIncrementalRem(w.plugin, slow(w.rem()));
        const [one, two] = first === 'dismissed' ? [dismissing, making] : [making, dismissing];
        const writing = one().catch(() => undefined);
        await pause(at);
        await two().catch(() => undefined);
        await writing;
        await pause(300);
        if (!all(w).some((e) => e.date === old.date)) lost.push(at);
      }));
      assert.deepEqual(lost.sort((a, b) => a - b), []);
    });
});
