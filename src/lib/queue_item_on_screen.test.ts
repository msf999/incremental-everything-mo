/**
 * FORK-ONLY (2026-12-23, R-029): which Incremental Rem the queue commands act on
 * (queue_item_on_screen.ts). Run with upstream's tests.
 */
import './sdk_test_env';
import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { currentIncRemKey, queueRowActionKey } from './consts';

// The two SDK values the module reads, which upstream's stand-in for the SDK does not carry. Set before
// the module is loaded, hence require().
const sdk = require('@remnote/plugin-sdk');
const PLUGIN_ITEM = 15;
const FLASHCARD = 1;
sdk.AppEvents = { ...sdk.AppEvents, QueueLoadCard: 'queue.load-card' };
sdk.QueueItemType = { ...sdk.QueueItemType, Plugin: PLUGIN_ITEM, ForwardCard: FLASHCARD };
const { incRemOnQueueScreen, registerQueueItemTracking, settledIncRemOnQueueScreen } =
  require('./queue_item_on_screen') as typeof import('./queue_item_on_screen');

const session = new Map<string, unknown>();
let screen: number | undefined;
let loadCard: (data: { cardId?: string } | undefined) => void = () => {};
let trackKey: () => Promise<void> = async () => {};

const storage = {
  getSession: async (k: string) => session.get(k),
  setSession: async (k: string, v: unknown) => {
    session.set(k, v);
    if (k === currentIncRemKey) await trackKey(); // the tracker fires for the same value too
  },
};
const plugin = {
  storage,
  queue: { getCurrentQueueScreenType: async () => screen },
  event: {
    addListener: (name: string, _key: undefined, cb: typeof loadCard) => {
      assert.equal(name, 'queue.load-card');
      loadCard = cb;
    },
  },
  track: (fn: (rp: any) => Promise<void>) => {
    trackKey = () => fn({ storage });
    void trackKey();
  },
} as any;

registerQueueItemTracking(plugin);

const realNow = Date.now;
let clock = 0; // ms added to the real time
Date.now = () => realNow() + clock;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** An item of ours comes up and says its name, as the queue does it. */
const show = async (remId: string) => {
  screen = PLUGIN_ITEM;
  loadCard({});
  await pause(2);
  await storage.setSession(currentIncRemKey, remId);
};

describe('the Incremental Rem on the queue’s screen', () => {
  beforeEach(async () => {
    clock += 60_000; // what the test before left is long past
    session.clear();
    await show('A');
  });

  it('is the one named while RemNote shows an item of ours', async () => {
    assert.deepEqual(await incRemOnQueueScreen(plugin), { remId: 'A', settled: true });
  });

  it('is none on a flashcard or the finished screen, whatever the name says', async () => {
    screen = FLASHCARD;
    loadCard({ cardId: 'card' });
    assert.deepEqual(await incRemOnQueueScreen(plugin), { settled: true });
    screen = undefined;
    assert.deepEqual(await incRemOnQueueScreen(plugin), { settled: true });
    assert.equal(await settledIncRemOnQueueScreen(plugin), undefined);
  });

  it('is unsettled between RemNote moving on and the new item’s name', async () => {
    await pause(2);
    loadCard({});
    assert.equal((await incRemOnQueueScreen(plugin)).settled, false);
    await pause(2);
    await storage.setSession(currentIncRemKey, 'B');
    assert.deepEqual(await incRemOnQueueScreen(plugin), { remId: 'B', settled: true });
  });

  it('is settled again when the same Rem comes back and says its name anew', async () => {
    await pause(2);
    loadCard({});
    await pause(2);
    await storage.setSession(currentIncRemKey, 'A');
    assert.deepEqual(await incRemOnQueueScreen(plugin), { remId: 'A', settled: true });
  });

  it('does not stay unsettled for good when an item never says its name', async () => {
    await pause(2);
    loadCard({});
    clock += 1600;
    assert.equal((await incRemOnQueueScreen(plugin)).settled, true);
  });

  it('is unsettled while a button of the answer row works on it', async () => {
    await storage.setSession(queueRowActionKey, { remId: 'A', at: Date.now() });
    assert.equal((await incRemOnQueueScreen(plugin)).settled, false);
    await storage.setSession(queueRowActionKey, null);
    assert.equal((await incRemOnQueueScreen(plugin)).settled, true);
  });

  it('takes no notice of a mark left by a button on another Rem, before an advance, or long ago', async () => {
    await storage.setSession(queueRowActionKey, { remId: 'B', at: Date.now() });
    assert.equal((await incRemOnQueueScreen(plugin)).settled, true);

    // The row's frame went with its item and never took the mark back; later the Rem comes again.
    await storage.setSession(queueRowActionKey, { remId: 'A', at: Date.now() });
    await pause(3);
    await show('A');
    assert.equal((await incRemOnQueueScreen(plugin)).settled, true);

    await storage.setSession(queueRowActionKey, { remId: 'A', at: Date.now() });
    clock += 8100;
    assert.equal((await incRemOnQueueScreen(plugin)).settled, true);
  });

  it('a command that opens something waits for the new item', async () => {
    await pause(2);
    loadCard({});
    const asked = settledIncRemOnQueueScreen(plugin);
    setTimeout(() => void storage.setSession(currentIncRemKey, 'B'), 120);
    assert.equal(await asked, 'B');
  });

  it('… or for the button at work, and then for what comes after it', async () => {
    await storage.setSession(queueRowActionKey, { remId: 'A', at: Date.now() });
    const asked = settledIncRemOnQueueScreen(plugin);
    setTimeout(() => loadCard({}), 80); // Next has saved and moved on
    setTimeout(() => void storage.setSession(currentIncRemKey, 'B'), 200);
    assert.equal(await asked, 'B');
  });

  it('… and finds none when a flashcard follows', async () => {
    await storage.setSession(queueRowActionKey, { remId: 'A', at: Date.now() });
    const asked = settledIncRemOnQueueScreen(plugin);
    setTimeout(() => {
      screen = FLASHCARD;
      loadCard({ cardId: 'card' });
    }, 80);
    assert.equal(await asked, undefined);
  });
});
