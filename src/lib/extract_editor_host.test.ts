/**
 * FORK-ONLY (2026-12-26): the ✎ Edit panel's opening and closing, and the index's watch over it (extract_editor.ts).
 * RemNote's focus as it is: one name, which is not cleared when the text it stands for goes. While it names a text
 * that is gone, RemNote's own queue keys are dead.
 */
import { ns, pause, quiet, sessionStore } from './sdk_test_fakes';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
const sdk = require('@remnote/plugin-sdk');
sdk.AppEvents = { QueueLoadCard: 'load', QueueExit: 'exit', URLChange: 'url' };
(globalThis as any).window = { screen: { availWidth: 1200, availHeight: 800 }, innerWidth: 1200, innerHeight: 800 };
import { currentIncRemKey, extractEditorTargetKey } from './consts';
const { registerExtractEditorHost, openExtractEditor, finishExtractEditing } =
  require('./extract_editor') as typeof import('./extract_editor');
quiet();

let last: any;

/** `openMs`: how long RemNote takes to open a panel; `callMs`: for any other call. */
async function remnote({ openMs = 0, callMs = 0 } = {}) {
  const s = sessionStore();
  const panels = new Set<string>();
  let made = 0;
  let focus: { rem: string; page?: string } | undefined;
  let screen: number | undefined = 15; // an item of ours
  const slow = async <T>(fn: () => T): Promise<T> => {
    if (callMs) await pause(callMs);
    return fn();
  };
  const plugin: any = ns({
    storage: ns({
      getSession: (k: string) => slow(() => s.session.get(k)),
      setSession: async (k: string, v: any) => {
        await slow(() => undefined);
        await s.storage.setSession(k, v);
      },
    }),
    event: ns(),
    window: ns({
      openFloatingWidget: async () => {
        const id = `panel ${++made}`;
        panels.add(id);
        await pause(openMs);
        return id;
      },
      closeFloatingWidget: (id: string) => slow(() => void panels.delete(id)),
      isFloatingWidgetOpen: (id: string) => slow(() => panels.has(id)),
      getURL: async () => '/flashcards',
    }),
    focus: ns({
      getFocusedRem: async () => (focus ? { _id: focus.rem } : undefined),
      getFocusedPortal: async () => (focus?.page ? { _id: focus.page } : undefined),
    }),
    widget: ns({ closePopup: async () => void (focus = undefined), getWidgetContext: async () => ({}) }),
    queue: ns({ getCurrentQueueScreenType: async () => screen }),
  });
  plugin.track = s.track(() => plugin);
  last = plugin;
  registerExtractEditorHost(plugin);
  await pause(5 + 3 * callMs);
  return {
    plugin, panels,
    /** The queue widget's name for its item, written again after every change of the Rem. */
    show: (id: string) => s.storage.setSession(currentIncRemKey, id),
    caretIn: (page: string | undefined) => void (focus = { rem: 'a line', page }),
    focus: () => focus?.page,
    finishedScreen: () => void (screen = undefined),
    target: () => s.session.get(extractEditorTargetKey)?.remId,
  };
}

describe('the ✎ Edit panel', () => {
  // The watch over a panel goes on for as long as one is meant to be open, and would keep this file from ending.
  afterEach(async () => finishExtractEditing(last));

  it('closes with Done, and gives the keyboard back', async () => {
    const w = await remnote();
    await w.show('A');
    await openExtractEditor(w.plugin, 'A', 'title');
    w.caretIn('A');
    await w.show('A');
    await pause(10);
    assert.equal(w.panels.size, 1);
    await finishExtractEditing(w.plugin);
    assert.deepEqual([w.panels.size, w.focus()], [0, undefined]);
  });

  it('stays while its item is shown as the source it has, whatever is typed', async () => {
    const w = await remnote();
    await w.show('the item');
    await openExtractEditor(w.plugin, 'its source', 'title', null, 'the item');
    w.caretIn('its source');
    await w.show('the item');
    await pause(20);
    assert.deepEqual([w.panels.size, w.target()], [1, 'its source']);
  });

  it('closes when Another puts a new item in its place, and gives the keyboard back', async () => {
    const w = await remnote();
    await w.show('A');
    await openExtractEditor(w.plugin, 'A', 'title');
    w.caretIn('A');
    await w.show('B');
    await pause(20);
    assert.deepEqual([w.panels.size, w.focus()], [0, undefined]);
  });

  it('Done leaves the caret in a note beside the queue where it is', async () => {
    const w = await remnote();
    await w.show('A');
    await openExtractEditor(w.plugin, 'A', 'title');
    w.caretIn('a note in the sidebar');
    await finishExtractEditing(w.plugin);
    assert.deepEqual([w.panels.size, w.focus()], [0, 'a note in the sidebar']);
  });

  for (const [what, speed] of [['to open one', { openMs: 100 }], ['with every call', { callMs: 50 }]] as const) {
    it(`is there once after two presses while RemNote is slow ${what}, and gone after Done`, async () => {
      const w = await remnote(speed);
      const first = openExtractEditor(w.plugin, 'A', 'title');
      await pause(80);
      await Promise.all([first, openExtractEditor(w.plugin, 'A', 'title')]);
      await pause(120);
      const open = w.panels.size;
      await finishExtractEditing(w.plugin);
      await pause(100);
      assert.deepEqual({ open, afterDone: w.panels.size }, { open: 1, afterDone: 0 });
    });
  }

  it('that opens after its item has gone is closed', async () => {
    const w = await remnote({ openMs: 100 });
    await w.show('A');
    const opening = openExtractEditor(w.plugin, 'A', 'title');
    await pause(40);
    await w.show('B'); // Skip right after ✎ Edit
    await opening;
    await pause(300);
    assert.equal(w.panels.size, 0);
  });

  it('does not stay over RemNote’s finished screen', async () => {
    const w = await remnote();
    await w.show('the last item');
    await openExtractEditor(w.plugin, 'the last item', 'title');
    w.caretIn('the last item');
    w.finishedScreen(); // Next, Skip or Dismiss: no event, and no new name
    await pause(3000);
    assert.deepEqual([w.panels.size, w.focus()], [0, undefined]);
  });
});
