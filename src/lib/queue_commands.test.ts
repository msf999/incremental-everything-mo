/**
 * FORK-ONLY (2026-12-26): which item the queue's commands work on, with their real bodies (register/commands.ts) on
 * the small queue in sdk_test_commands.ts. The rules are in queue_item_on_screen.ts and action_guard.ts.
 */
import { makeQueue } from './sdk_test_commands';
import { pause } from './sdk_test_fakes';
import { nextRepDateSlotCode, powerupCode, queueShownDocumentKey, queueWidgetInstanceKey } from './consts';
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';

describe('a review by keyboard', () => {
  it('is recorded on the item on screen, once for each press', async () => {
    const w = await makeQueue(['A', 'B', 'C']);
    w.mountMs = 100;
    await w.press('next-in-queue-alt');
    await w.press('next-in-queue-alt');
    assert.deepEqual([w.reviews('A'), w.reviews('B'), w.onScreen()], [1, 1, 'C']);
  });

  it('is not recorded on an item skipped before it, however long the next one takes to appear', async () => {
    const w = await makeQueue(['A', 'B', 'C']);
    w.mountMs = 2500;
    await w.press('skip-in-queue');
    assert.equal(w.onScreen(), 'B');
    await pause(150);
    await w.press('next-in-queue-alt');
    assert.equal(w.reviews('A'), 0, 'A was skipped, not reviewed');
    assert.equal(w.onScreen(), 'B', 'B must still be there: nobody has seen it');
  });

  it('does not take the next item away when the queue has moved on while it was saved', async () => {
    const w = await makeQueue(['A', 'B', 'C']);
    w.mountMs = 100;
    const next = w.press('next-in-queue-alt');
    await pause(120);
    w.moveOn(); // the row's Skip, or RemNote's own key
    await next;
    assert.deepEqual(w.left, ['A'], 'B has been on screen for a moment only');
  });
});

describe('Cmd/Ctrl+→ (2026-12-28)', () => {
  it('with the caret in a text is that text’s key: nothing is reviewed, and nothing said', async () => {
    const w = await makeQueue(['A', 'B', 'C']);
    w.mountMs = 100;
    const none = w.plugin.focus.getFocusedRem;
    w.plugin.focus.getFocusedRem = async () => w.plugin.rem.findOne('A'); // typing in the ✎ Edit panel
    await w.press('next-in-queue');
    assert.deepEqual([w.reviews('A'), w.onScreen(), w.toasts], [0, 'A', []]);
    w.plugin.focus.getFocusedRem = none;
    await w.press('next-in-queue');
    assert.deepEqual([w.reviews('A'), w.onScreen()], [1, 'B']);
  });

  it('is the queue’s key when the cursor is one that nobody put there (2026-12-30)', async () => {
    // What RemNote answers after a click within 0.2 s of a scroll in the item (queue_text_selection.test.ts).
    const w = await makeQueue(['A', 'B', 'C']);
    w.mountMs = 100;
    const line = { _id: 'a line of A', text: ['a line of A'] };
    Object.assign(w.plugin.focus, { getFocusedRem: async () => line, getFocusedPortal: async () => ({ _id: 'A' }) });
    Object.assign(w.plugin.editor, {
      getSelection: async () => ({ type: 'Text', remId: line._id, range: { start: 3, end: 3 }, richText: [] }),
      getCaretPosition: async () => ({ left: 200, top: 300, width: 0, height: 18 }),
    });
    w.plugin.window.getFocusedPaneId = async () => 'pane';
    w.plugin.widget.getDimensions = async () => ({ left: 100, top: 100, width: 800, height: 600 });
    await w.setSession(queueWidgetInstanceKey, 7);
    await w.setSession(queueShownDocumentKey, { itemId: 'A', documentId: 'A' });
    await w.press('next-in-queue');
    assert.deepEqual([w.reviews('A'), w.onScreen(), w.toasts], [1, 'B', []]);
  });
});

describe('a command that opens a popup', () => {
  for (const [name, id] of [
    ['Reschedule (Ctrl+J)', 'reschedule-incremental'],
    ['Change Priority (Opt+P)', 'set-priority'],
    ['Repetition History (Ctrl+Shift+H)', 'open-repetition-history'],
  ]) {
    it(`pressed while Opt+T is saving, opens for the item that comes: ${name}`, async () => {
      const w = await makeQueue(['A', 'B', 'C']);
      w.mountMs = 100;
      const next = w.press('next-in-queue-alt');
      await pause(60); // Next saves for about 0.2 s
      assert.equal(w.onScreen(), 'A');
      await w.press(id);
      await next;
      assert.equal(w.onScreen(), 'B');
      assert.deepEqual(w.popups.map((p) => p.remId), ['B'], 'the popup lies over B');
    });
  }

  it('waits for the item that comes when the queue has just moved on', async () => {
    const w = await makeQueue(['A', 'B', 'C']);
    w.mountMs = 300;
    w.moveOn();
    await w.press('reschedule-incremental');
    assert.deepEqual(w.popups.map((p) => p.remId), ['B']);
  });
});

describe('Opt+X on the item on screen (2026-12-27)', () => {
  after(() => require('./second_press').endSecondPress()); // its clock would keep this process waiting
  const ASKS = /^Press Opt\+X again to dismiss "/;

  it('says on its card what a second press will do, and does nothing yet', async () => {
    const w = await makeQueue(['A', 'B', 'C']);
    await w.press('toggle-incremental');
    await pause(20);
    assert.match(w.card() ?? 'no card', ASKS);
    assert.deepEqual([w.onScreen(), w.jobs(), w.toasts], ['A', [], []]);
  });

  it('pressed twice, dismisses it and takes the card away', async () => {
    const w = await makeQueue(['A', 'B', 'C']);
    await w.press('toggle-incremental');
    await pause(20);
    await w.press('toggle-incremental');
    await pause(20);
    assert.deepEqual([w.onScreen(), w.jobs(), w.card()], ['B', ['dismiss A'], undefined]);
  });

  it('a press that comes to nothing takes the card away too', async () => {
    const w = await makeQueue(['A', 'B', 'C']);
    await w.press('toggle-incremental');
    await pause(20);
    // Reviewed on another device meanwhile: such an item is not dismissed from here.
    const inThreeDays = await w.plugin.date.getDailyDoc(new Date(Date.now() + 3 * 86400000));
    await (await w.plugin.rem.findOne('A')).setPowerupProperty(powerupCode, nextRepDateSlotCode, [{ i: 'q', _id: inThreeDays._id }]);
    await w.press('toggle-incremental');
    await pause(20);
    assert.match(w.toasts.join(), /^Already reviewed/);
    assert.deepEqual([w.onScreen(), w.jobs(), w.card()], ['A', [], undefined]);
  });

  it('asks again for the item that has come meanwhile', async () => {
    const w = await makeQueue(['A', 'B', 'C']);
    await w.press('toggle-incremental');
    await pause(20);
    await w.press('skip-in-queue');
    await pause(20);
    assert.equal(w.card(), undefined, 'the question went with its item');
    await w.press('toggle-incremental');
    await pause(20);
    assert.match(w.card() ?? 'no card', ASKS);
    assert.deepEqual([w.onScreen(), w.jobs()], ['B', []]);
  });
});
