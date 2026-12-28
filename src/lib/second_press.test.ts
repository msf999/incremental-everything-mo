/** FORK-ONLY (2026-12-27): the card on which Opt+X in the queue asks for its second press (second_press.ts). */
import { ns, quiet, sessionStore } from './sdk_test_fakes';
import { beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { currentIncRemKey, SECOND_PRESS_FLOAT, secondPressKey } from './consts';

quiet();
const { askForSecondPress, endSecondPress, isSecondPress } = require('./second_press') as typeof import('./second_press');

/** RemNote: its floats, its queue's screen, its events. */
const { session, storage, track } = sessionStore();
const listeners: Record<string, ((d?: unknown) => void)[]> = {};
const floats = new Map<string, string>();
let opened = 0;
let refuses = false;
let slow = 0;
let noStyles = true; // the first question of all: RemNote does not take the page's styles
let screen: number | undefined;
let toasts: string[] = [];
const plugin: any = ns({
  storage: ns(storage),
  track: track(() => plugin),
  event: ns({ addListener: (name: string, _k: unknown, fn: () => void) => void (listeners[name] ??= []).push(fn) }),
  app: ns({
    toast: async (m: string) => void toasts.push(m),
    registerCSS: async () => {
      if (noStyles) throw new Error('refused');
    },
  }),
  queue: ns({ getCurrentQueueScreenType: async () => screen }),
  window: ns({
    openFloatingWidget: async (name: string) => {
      if (refuses) throw new Error('refused');
      if (slow) await new Promise((r) => setTimeout(r, slow));
      floats.set(`float ${++opened}`, name);
      return `float ${opened}`;
    },
    isFloatingWidgetOpen: async (id: string) => floats.has(id),
    closeFloatingWidget: async (id: string) => void floats.delete(id),
  }),
});
require('./queue_item_on_screen').registerQueueItemTracking(plugin);
const say = (event: string, data?: unknown) => listeners[event].forEach((fn) => fn(data));

/** What is still on its way is done; no time passes. */
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };
const pass = async (ms: number) => {
  for (; ms > 0; ms -= 50) {
    mock.timers.tick(Math.min(50, ms));
    await settle();
  }
};
/** The words the person can read: of every card that is up. */
const cards = () => {
  const card = session.get(secondPressKey);
  return [...floats.values()].map((name) => name === SECOND_PRESS_FLOAT && card && Date.now() < card.until ? card.message : 'empty');
};
const ask = async (key = 'dismiss A', message = 'Again for A') => (askForSecondPress(plugin, key, message), settle());

describe('the card for a second Opt+X', () => {
  beforeEach(async () => {
    mock.timers.reset();
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.UTC(2026, 11, 27) + opened * 60_000 } as any);
    endSecondPress();
    await settle();
    floats.clear();
    [toasts, refuses, slow, screen] = [[], false, 0, 15];
  });

  it('comes also when RemNote does not take the style that puts it in its place', async () => {
    await ask();
    noStyles = false;
    assert.deepEqual([cards(), toasts], [['Again for A'], []]);
  });

  it('says what is asked, without one of the toasts RemNote drops', async () => {
    await ask();
    assert.deepEqual([cards(), toasts], [['Again for A'], []]);
    assert.equal(await isSecondPress('dismiss A'), true);
  });

  it('stays for six seconds, and a second press counts as long', async () => {
    await ask();
    await pass(5900);
    assert.deepEqual([cards(), await isSecondPress('dismiss A')], [['Again for A'], true]);
    await pass(100);
    assert.deepEqual([cards(), await isSecondPress('dismiss A')], [[], false]);
  });

  it('a second press after that does not count either while the timers are late', async () => {
    await ask();
    (mock.timers as any).setTime(Date.now() + 6000); // the clock alone: no timer has run
    assert.deepEqual([cards(), await isSecondPress('dismiss A')], [['empty'], false]);
  });

  it('is up again when it is asked again', async () => {
    await ask();
    await pass(7000);
    await ask();
    assert.deepEqual([cards(), await isSecondPress('dismiss A')], [['Again for A'], true]);
  });

  it('a press on something else asks anew, on the same card and for its own six seconds', async () => {
    await ask();
    await pass(4000);
    assert.equal(await isSecondPress('dismiss B'), false);
    await ask('dismiss B', 'Again for B');
    assert.deepEqual([cards(), await isSecondPress('dismiss A')], [['Again for B'], false]);
    await pass(4000);
    assert.deepEqual([cards(), await isSecondPress('dismiss B')], [['Again for B'], true]);
  });

  it('goes once it is answered', async () => {
    await ask();
    endSecondPress();
    await settle();
    assert.deepEqual([cards(), await isSecondPress('dismiss A')], [[], false]);
  });

  it('two quick presses: the second counts though the card is not open yet, and none comes any more', async () => {
    const before = opened;
    askForSecondPress(plugin, 'dismiss A', 'Again for A');
    assert.equal(await isSecondPress('dismiss A'), true);
    endSecondPress();
    await settle();
    assert.deepEqual([cards(), opened - before], [[], 0]);
  });

  it('a card that is slow to open: pressed again before it can be read, the question is only asked anew (2026-12-28)', async () => {
    slow = 2500;
    await ask();
    await pass(1000);
    assert.deepEqual([cards(), await isSecondPress('dismiss A')], [[], false]);
    await ask();
    await pass(4000); // the first opening has ended, and the second question stands on that card
    assert.deepEqual([cards(), await isSecondPress('dismiss A')], [['Again for A'], true]);
  });

  it('asked for something else right after the answer: that card stays', async () => {
    await ask();
    endSecondPress();
    await ask('dismiss B', 'Again for B');
    assert.deepEqual([cards(), await isSecondPress('dismiss B')], [['Again for B'], true]);
  });

  for (const [what, happens] of [
    ['another item or card comes', () => say('QueueLoadCard', {})],
    ['another Incremental Rem comes in the same slot (Another)', () => void storage.setSession(currentIncRemKey, `B${opened}`)],
    ['the queue is left', () => say('URLChange')],
  ] as [string, () => void][])
    it(`goes when ${what}, and the item asked about is asked about again`, async () => {
      await ask();
      happens();
      await settle();
      assert.deepEqual([cards(), await isSecondPress('dismiss A')], [[], false]);
    });

  it('goes on the finished screen, of which RemNote says nothing', async () => {
    await ask();
    screen = undefined;
    await pass(300);
    assert.deepEqual([cards(), await isSecondPress('dismiss A')], [[], false]);
  });

  it('closed by RemNote itself, it no longer counts and comes back when asked again', async () => {
    await ask();
    floats.clear();
    assert.equal(await isSecondPress('dismiss A'), false);
    await ask();
    assert.deepEqual([cards(), await isSecondPress('dismiss A')], [['Again for A'], true]);
  });

  it('is a toast when RemNote refuses the card, and a second press counts all the same', async () => {
    refuses = true;
    await ask();
    assert.deepEqual([toasts, cards(), await isSecondPress('dismiss A')], [['Again for A'], [], true]);
  });
});
