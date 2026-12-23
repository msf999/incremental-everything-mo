/** FORK-ONLY (2026-12-23): the empty-queue rescue when its queue is left and opened again (queue_empty_start.ts). */
import './sdk_test_env';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

// The rescue waits in seconds; here they pass thirty times faster.
const FASTER = 30;
const realTimeout = globalThis.setTimeout;
const realNow = Date.now;
const start = realNow();
globalThis.setTimeout = ((fn: () => void, ms = 0) => realTimeout(fn, ms / FASTER)) as unknown as typeof setTimeout;
Date.now = () => start + (realNow() - start) * FASTER;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** RemNote's queue as the rescue meets it: no flashcards, one Incremental Rem due. */
const remnote = { url: '/w/kb/doc', screen: undefined as string | undefined, held: false, pops: 0, broken: false };
/** The plugin's side: the queue its candidates are built for, and its last answer to GetNextCard. */
const ours = { primedFor: '', seq: 0, answered: false };

const prefetch = require('./queue_prefetch');
const replace = (name: string, value: unknown) =>
  Object.defineProperty(prefetch, name, { value, configurable: true, writable: true });
replace('hasPrefetchedCandidate', (i: any) => ours.primedFor === i.subQueueId);
replace('keepLookingForCandidate', () => false);
replace('waitForPrimedPrefetch', async (_p: unknown, i: any, timeoutMs: number) => {
  const deadline = Date.now() + timeoutMs;
  while (ours.primedFor !== i.subQueueId) {
    if (Date.now() >= deadline) return false;
    await sleep(50);
  }
  return true;
});
const { rescueEmptyQueueStart, resetEmptyQueueRescue } = require('./queue_empty_start') as typeof import('./queue_empty_start');

let queue = '';
const probe = { seq: () => ours.seq, answeredWithIncRem: () => ours.answered };
const plugin = {
  window: { getURL: async () => remnote.url },
  queue: {
    getCurrentQueueScreenType: async () => remnote.screen,
    getNumRemainingCards: async () => 0,
    // A pop shows what RemNote holds, then asks the plugin for the slot after it.
    removeCurrentCardFromQueue: async () => {
      remnote.pops++;
      if (remnote.held && !remnote.broken) remnote.screen = 'Plugin';
      getNextCard();
    },
  },
} as any;

function getNextCard() {
  ours.seq++;
  ours.answered = ours.primedFor === queue;
  remnote.held = ours.answered;
  rescueEmptyQueueStart(plugin, { mode: 'normal', subQueueId: queue } as any, probe);
}

const reset = (url: string) => {
  Object.assign(remnote, { url, screen: undefined, held: false });
  Object.assign(ours, { primedFor: '', answered: false });
  resetEmptyQueueRescue();
};
/** The queue opens on its finished screen: the first question comes before the candidates are built. */
const open = (id: string) => {
  queue = id;
  reset(`/flashcards/${id}`);
  getNextCard();
  setTimeout(() => (ours.primedFor = id), 200);
};
const leave = () => reset('/w/kb/doc');
const shown = async (withinMs: number) => {
  const deadline = Date.now() + withinMs;
  while (remnote.screen === undefined && Date.now() < deadline) await sleep(20);
  return remnote.screen !== undefined;
};

// Each case has a queue of its own, so what the one before it left running does not reach it.
describe('a queue with Incremental Rems and no flashcards', () => {
  it('shows its first item', async () => {
    remnote.pops = 0;
    open('first');
    assert.equal(await shown(5000), true);
    assert.equal(remnote.pops, 2);
    leave();
  });

  for (const away of [100, 1500, 4000]) {
    it(`shows it again when the queue was left the moment it appeared, ${away} ms later`, async () => {
      open(`left-${away}`);
      assert.equal(await shown(5000), true);
      leave();
      await sleep(away);
      open(`left-${away}`);
      assert.equal(await shown(6000), true, 'stayed on the finished screen');
      leave();
    });
  }

  it('gives up after three tries on a finished screen that stays', async () => {
    Object.assign(remnote, { pops: 0, broken: true });
    open('broken');
    await sleep(12_000);
    assert.equal(remnote.pops, 3);
    leave();
  });
});
