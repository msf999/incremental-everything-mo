/**
 * FORK-ONLY (2026-12-23, R-029): adding a session by hand with a new date (history_edit.ts ›
 * addExternalSessionRep) says so when RemNote did not take it. Run with upstream's tests.
 */
import './sdk_test_env';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { addExternalSessionRep } from './history_edit';
import { powerupCode, repHistorySlotCode } from './consts';

const DAY = 24 * 60 * 60 * 1000;
const T0 = new Date(2026, 10, 1, 9, 0, 0).getTime();

function fakePlugin(opts: { dailyDocs: boolean }) {
  const before = JSON.stringify([{ date: T0, scheduled: T0, interval: 5, eventType: 'rep', nextRepMs: T0 + 5 * DAY }]);
  const slots: Record<string, unknown> = { [repHistorySlotCode]: before };
  const rem = {
    _id: 'A',
    text: ['Rem A'],
    hasPowerup: async (code: string) => code === powerupCode,
    getPowerupProperty: async (_code: string, slot: string) => slots[slot] ?? '',
    getPowerupPropertyAsRichText: async () => [],
    setPowerupProperty: async (_code: string, slot: string, value: any[]) => {
      slots[slot] = value[0];
    },
    getParentRem: async () => undefined,
  };
  const session: Record<string, unknown> = {};
  const plugin = {
    rem: { findOne: async (id: string) => (id === 'A' ? rem : undefined) },
    // RemNote gives no Daily Document: what a failed save looks like from here.
    date: { getDailyDoc: async () => (opts.dailyDocs ? { _id: 'daily' } : undefined) },
    storage: {
      getSession: async (k: string) => session[k],
      setSession: async (k: string, v: unknown) => void (session[k] = v),
    },
    richText: {
      rem: () => ({ value: async () => [{ i: 'q', _id: 'daily' }] }),
      normalize: async (t: unknown) => t,
      toString: async (t: unknown[]) => t.join(''),
    },
  } as any;
  return { plugin, history: () => slots[repHistorySlotCode] as string, before };
}

const session = { date: T0 + DAY, reviewTimeSeconds: 600, nextRepDate: T0 + 10 * DAY };

describe('adding a session with a new next date', () => {
  it('reports a save that RemNote did not take, and leaves the history as it was', async () => {
    const { plugin, history, before } = fakePlugin({ dailyDocs: false });
    const result = await addExternalSessionRep(plugin, 'A', session);
    assert.equal(history(), before);
    assert.equal(result.ok, false);
    assert.match(result.error ?? '', /Could not save/);
  });

  it('reports success when it was saved', async () => {
    const { plugin, history } = fakePlugin({ dailyDocs: true });
    const result = await addExternalSessionRep(plugin, 'A', session);
    assert.deepEqual(result, { ok: true, rescheduled: true });
    assert.equal(JSON.parse(history()).length, 2);
  });
});
