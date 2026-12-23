/**
 * FORK-ONLY (2026-12-23): when the remembered selection may stand in for the real one
 * (editor_selection.ts). Run with upstream's tests.
 */
import './sdk_test_env';
import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

const sdk = require('@remnote/plugin-sdk');
sdk.SelectionType = { ...sdk.SelectionType, Text: 'Text', Rem: 'Rem' };
sdk.AppEvents = { ...sdk.AppEvents, EditorSelectionChanged: 'selection' };
const { getEffectiveSelection, getEffectiveSelectionWithSource, registerSelectionTracker, SELECTION_CACHE_TTL_MS } =
  require('./editor_selection') as typeof import('./editor_selection');

const session = new Map<string, unknown>();
/** What RemNote answers now. */
const now = { live: undefined as any, rems: undefined as any, focused: undefined as string | undefined };
let changed: () => Promise<void> = async () => {};
const plugin = {
  editor: { getSelection: async () => now.live, getSelectedRem: async () => now.rems },
  focus: { getFocusedRem: async () => (now.focused ? { _id: now.focused } : undefined) },
  storage: { getSession: async (k: string) => session.get(k), setSession: async (k: string, v: unknown) => session.set(k, v) },
  event: { addListener: (_event: string, _key: undefined, cb: () => Promise<void>) => (changed = cb) },
} as any;
registerSelectionTracker(plugin);

const realNow = Date.now;
let clock = 0;
Date.now = () => realNow() + clock;
const cursorIn = (remId: string) => ({ type: 'Text', remId, richText: [], isReverse: false, range: { start: 3, end: 3 } });
/** The cursor goes into a line, as RemNote reports it, and is remembered. */
const typeIn = async (remId: string) => {
  now.live = cursorIn(remId);
  now.focused = remId;
  await changed();
};

describe('the remembered selection', () => {
  beforeEach(async () => {
    session.clear();
    now.rems = undefined;
    await typeIn('last line');
  });

  it('gives way to the selection itself', async () => {
    now.live = cursorIn('title');
    assert.deepEqual(await getEffectiveSelection(plugin), now.live);
  });

  it('stands in for it while the omnibar has the focus: a line, or several Rems', async () => {
    now.live = now.focused = undefined;
    assert.equal((await getEffectiveSelection(plugin)).remId, 'last line');
    now.live = { type: 'Rem', remIds: ['one', 'two'] };
    await changed();
    now.live = undefined;
    const { selection, source } = await getEffectiveSelectionWithSource(plugin);
    assert.deepEqual([selection.remIds, source], [['one', 'two'], 'cache']);
  });

  it('does not when RemNote names a focused Rem, as in the title after a value was picked', async () => {
    now.live = undefined;
    now.focused = 'document';
    assert.deepEqual(await getEffectiveSelectionWithSource(plugin), { selection: undefined });
  });

  it('is gone after a while', async () => {
    now.live = now.focused = undefined;
    clock += SELECTION_CACHE_TTL_MS;
    assert.equal(await getEffectiveSelection(plugin), undefined);
  });
});
