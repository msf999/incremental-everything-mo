/** FORK-ONLY (2026-12-23): opening the queue's item in RemNote (open_from_queue.ts). Run with upstream's tests. */
import './sdk_test_env';
import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

const helpers = require('./incRemHelpers');
let type = 'rem';
Object.defineProperty(helpers, 'determineIncRemType', { value: async () => type, configurable: true, writable: true });
const { openFromQueue } = require('./open_from_queue') as typeof import('./open_from_queue');

const calls: string[] = [];
let url = '/flashcards/doc';
/** How many times RemNote still says "queue" after it was told to open the Rem. */
let stays = 0;
let fails = false;
const plugin = {
  window: {
    openRem: async () => {
      if (fails) throw new Error('gone');
      calls.push('openRem');
    },
    getURL: async () => (stays-- > 0 ? url : '/w/kb/doc'),
  },
  queue: { removeCurrentCardFromQueue: async () => calls.push('advance') },
  app: { toast: async (text: string) => calls.push('toast: ' + text) },
} as any;
const rem = { _id: 'item', openRemAsPage: async () => calls.push('openRemAsPage') } as any;

describe('opening the queue\'s item', () => {
  beforeEach(() => {
    calls.length = 0;
    type = 'rem';
    stays = 0;
    fails = false;
  });

  it('opens the Rem and waits for RemNote to leave the queue, without moving the queue on', async () => {
    stays = 2;
    assert.equal(await openFromQueue(plugin, rem), true);
    assert.deepEqual(calls, ['openRem']);
  });

  it('opens a note under a PDF as its own page', async () => {
    type = 'pdf-note';
    assert.equal(await openFromQueue(plugin, rem), true);
    assert.deepEqual(calls, ['openRemAsPage']);
  });

  it('says so when RemNote stays in the queue, or cannot open the Rem', async () => {
    stays = 99;
    assert.equal(await openFromQueue(plugin, rem, 150), false);
    fails = true;
    assert.equal(await openFromQueue(plugin, rem, 150), false);
    assert.deepEqual(calls.map((c) => c.slice(0, 5)), ['openR', 'toast', 'toast']);
  });
});
