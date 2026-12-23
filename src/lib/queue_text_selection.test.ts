/**
 * FORK-ONLY (2026-12-23, R-036): the words selected in the queue, kept for Opt+X
 * (queue_text_selection.ts). Run with upstream's tests.
 */
import './sdk_test_env';
import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

// The SDK values the modules read, which upstream's stand-in for the SDK does not carry. Set before
// the modules are loaded, hence require().
const sdk = require('@remnote/plugin-sdk');
sdk.SelectionType = { ...sdk.SelectionType, Text: 'Text', Rem: 'Rem' };
sdk.AppEvents = { ...sdk.AppEvents, QueueLoadCard: 'load', EditorSelectionChanged: 'selection' };
sdk.QueueItemType = { ...sdk.QueueItemType, Plugin: 15 };
const { forgetWordsSelectedInQueue, registerQueueWordsTracking, wordsSelectedInQueue } =
  require('./queue_text_selection') as typeof import('./queue_text_selection');
const { registerQueueItemTracking } = require('./queue_item_on_screen') as typeof import('./queue_item_on_screen');

const LINE = 'red characteristically blue';
const rems: Record<string, { text: any[]; backText?: any[] }> = {};
const listeners: Record<string, (data: any) => void> = {};
let name: string | undefined;
let trackName: () => Promise<void> = async () => {};
/** What RemNote itself says is selected. */
let live: any;
let reads = 0;
const plugin = {
  rem: { findOne: async (id: string) => rems[id] },
  event: { addListener: (event: string, _key: undefined, cb: (data: any) => void) => (listeners[event] = cb) },
  editor: { getSelection: async () => (reads++, live) },
  track: (fn: (rp: any) => Promise<void>) => (trackName = () => fn({ storage: { getSession: async () => name } })),
} as any;
registerQueueItemTracking(plugin);
registerQueueWordsTracking(plugin);

const realNow = Date.now;
let clock = 0;
Date.now = () => realNow() + clock;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

const event = (from?: number, to = from) =>
  listeners.selection(from === undefined ? {} : { anchor: { path: 0, offset: from }, focus: { path: 0, offset: to } });
const text = (from: number, to: number, line = LINE) => ({
  type: 'Text',
  remId: 'line',
  richText: [line.slice(from, to)],
  range: { start: from, end: to },
  isReverse: false,
});
/**
 * A double-click on a word, as RemNote was seen to report it: two carets and the word at once, the
 * answer only some ms later, and after `lasts` ms the queue has the focus back.
 */
const select = async (from: number, to: number, lasts = 20) => {
  event(from + 2);
  event();
  event(from, to);
  event();
  await pause(10);
  live = text(from, to);
  event(from, to);
  await pause(lasts);
  live = undefined;
  event(from, to);
  event();
  await pause(5);
};
const selected = async () => (await wordsSelectedInQueue(plugin))?.richText;

describe('the words selected in the queue', () => {
  beforeEach(async () => {
    clock += 120_000;
    live = undefined;
    rems.line = { text: [LINE] };
    listeners.load({});
    name = 'item';
    await trackName();
    clock += 1000;
    event(0);
    await pause(5);
  });

  it('are still known after the queue has taken the focus back', async () => {
    assert.equal(await selected(), undefined);
    await select(4, 22);
    assert.deepEqual(await selected(), ['characteristically']);
    clock += 50_000;
    assert.deepEqual(await selected(), ['characteristically']);
  });

  it('are forgotten when other text is clicked', async () => {
    await select(4, 22);
    event(1);
    assert.equal(await selected(), undefined);
  });

  it('are not replaced by the older ones when a new selection could not be read', async () => {
    await select(4, 22);
    event(0, 3);
    await pause(110);
    assert.equal(await selected(), undefined);
  });

  it('are the last ones of a drag, whose end is reported while an earlier part is still being read', async () => {
    let answer: (v: any) => void = () => {};
    const getSelection = plugin.editor.getSelection;
    plugin.editor.getSelection = () => new Promise((r) => (answer = r));
    event(4, 8);
    event(4, 22);
    plugin.editor.getSelection = async () => text(4, 22);
    answer(text(4, 8));
    await pause(10);
    plugin.editor.getSelection = getSelection;
    assert.deepEqual(await selected(), ['characteristically']);
  });

  it('are not looked for when there is only a caret, nor for long when RemNote never answers', async () => {
    reads = 0;
    event(3);
    await pause(20);
    assert.equal(reads, 0);
    event(4, 22);
    await pause(150);
    const after = reads;
    assert.ok(after > 3 && after < 40, `${after} reads`);
    await pause(40);
    assert.equal(reads, after);
  });

  it('belong to the item on screen: gone with the next card, and with another Rem in the same slot', async () => {
    await select(4, 22);
    clock += 1000;
    listeners.load({ cardId: 'card' });
    assert.equal(await selected(), undefined);

    clock += 1000;
    event(1);
    await select(4, 22);
    clock += 1000;
    await trackName(); // the same Rem says its name again: nothing has changed
    assert.deepEqual(await selected(), ['characteristically']);
    name = 'swapped in';
    await trackName();
    assert.equal(await selected(), undefined);
  });

  it('are not kept for ever', async () => {
    await select(4, 22);
    clock += 61_000;
    assert.equal(await selected(), undefined);
  });

  it('must still be in their Rem, on its front or its back', async () => {
    await select(4, 22);
    rems.line = { text: ['something else'] };
    assert.equal(await selected(), undefined);
    rems.line = { text: ['front'], backText: [{ i: 'm', text: 'red characteris', b: true }, { i: 'm', text: 'tically blue' }] };
    assert.deepEqual(await selected(), ['characteristically']);
    delete rems.line;
    assert.equal(await selected(), undefined);
  });

  it('are used once, until they are selected anew', async () => {
    await select(4, 22);
    forgetWordsSelectedInQueue();
    live = text(4, 22);
    event(4, 22); // the same words, reported once more
    await pause(10);
    assert.equal(await selected(), undefined);
    await select(4, 22);
    assert.deepEqual(await selected(), ['characteristically']);
  });
});
