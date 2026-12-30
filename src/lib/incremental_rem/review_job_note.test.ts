/**
 * FORK-ONLY (2026-12-25): a review job whose write fails gives the typed note back (review_jobs.ts).
 * Run with upstream's tests.
 */
import '../sdk_test_env';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ReviewJob } from './review_jobs';

const replace = (module: string, name: string, value: unknown) =>
  Object.defineProperty(require(module), name, { value, configurable: true, writable: true });

const incRem = { remId: 'item', nextRepDate: 0, priority: 20, prioritySource: 'slot', history: [] };
let saves = false;
let readable = true;
let written: { notes?: string }[] = [];
replace('./index', 'getIncrementalRemFromRem', async () => {
  if (!readable) throw new Error('Plugin Error: refused');
  return { ...incRem };
});
replace('../scheduler', 'updateSRSDataForRem', async (_p: unknown, _id: string, _date: number, history: typeof written) => {
  if (!saves) return false;
  written = history;
  return history;
});
replace('../history_utils', 'addToIncrementalHistory', async () => undefined);
replace('../video_position', 'buildVideoContext', async () => undefined);
const { runReviewJob } = require('./review_jobs') as typeof import('./review_jobs');

const session = new Map<string, unknown>();
const plugin = {
  rem: {
    findOne: async (id: string) => ({ _id: id, text: ['item'], hasPowerup: async () => true, getSources: async () => [] }),
  },
  storage: {
    getSession: async (key: string) => session.get(key),
    setSession: async (key: string, value: unknown) => void session.set(key, value),
    getSynced: async () => undefined,
  },
  settings: { getSetting: async () => undefined },
} as any;

const base = { id: 'job', remId: 'item', confirmedAt: Date.now() };
const jobs: Record<string, ReviewJob> = {
  reschedule: { ...base, kind: 'reschedule', intervalDays: 5, newPriority: 20, context: 'queue', reviewTimeSeconds: 3 },
  'the date picker': { ...base, kind: 'manualOffset', offsetDays: 1 },
  'the review popup': { ...base, kind: 'new', intervalDays: 5, reviewTimeSeconds: 3, recordRep: false },
};
const parked = 'pending-review-note-item';

describe('a typed review note', () => {
  for (const [name, job] of Object.entries(jobs)) {
    it(`outlives a write that failed, and goes with the next one: ${name}`, async () => {
      session.set(parked, 'typed');
      saves = false;
      await assert.rejects(runReviewJob(plugin, job, new Map()), /could not be written/);
      assert.equal(session.get(parked), 'typed');

      saves = true;
      await runReviewJob(plugin, job, new Map());
      assert.equal(written[written.length - 1].notes, 'typed');
      assert.equal(session.get(parked), null);
    });
  }

  // (2026-12-30) Until the entry is made the note stands in the job alone.
  it('typed in the Reschedule popup outlives a reading that RemNote refuses, beside the one typed under the item', async () => {
    const job = { ...jobs.reschedule, note: 'why postponed' } as ReviewJob;
    for (const [before, after] of [[null, 'why postponed'], ['typed', 'typed\nwhy postponed']]) {
      session.set(parked, before);
      readable = false;
      await assert.rejects(runReviewJob(plugin, job, new Map()), /refused/);
      readable = true;
      assert.equal(session.get(parked), after);
    }
  });

  it('typed there is kept once when it is the write that fails', async () => {
    session.set(parked, null);
    saves = false;
    await assert.rejects(runReviewJob(plugin, { ...jobs.reschedule, note: ' why postponed ' } as ReviewJob, new Map()), /could not be written/);
    assert.equal(session.get(parked), 'why postponed');
  });
});
