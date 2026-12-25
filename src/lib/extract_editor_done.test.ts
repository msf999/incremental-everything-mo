// FORK-ONLY (2026-12-25): when the user is done in the ✎ Edit panel, RemNote must let go of the panel's
// text, or its own queue keys stay dead until the next item (reproduced live, both layouts).
import './sdk_test_env';
import test from 'node:test';
import assert from 'node:assert/strict';

const { finishExtractEditing } = require('./extract_editor') as typeof import('./extract_editor');
const { extractEditorFloatIdKey, extractEditorTargetKey } = require('./consts') as typeof import('./consts');

function fakePlugin(focusedRem: string | undefined | Error, target = 'item') {
  const session = new Map<string, unknown>([
    [extractEditorTargetKey, { remId: target }],
    [extractEditorFloatIdKey, 'float-1'],
  ]);
  const calls: string[] = [];
  const plugin = {
    focus: {
      getFocusedRem: async () => {
        if (focusedRem instanceof Error) throw focusedRem;
        return focusedRem ? { _id: focusedRem } : undefined;
      },
      getFocusedPortal: async () => undefined,
    },
    widget: { closePopup: async (restore?: boolean) => void calls.push(`closePopup(${restore})`) },
    window: { closeFloatingWidget: async (id: string) => void calls.push(`closeFloat(${id})`) },
    storage: {
      getSession: async (key: string) => session.get(key),
      setSession: async (key: string, value: unknown) => void session.set(key, value),
    },
  };
  return { plugin: plugin as any, calls, session };
}

test('the text is let go before the panel closes: its frame goes with it', async () => {
  const { plugin, calls, session } = fakePlugin('a line of the item');
  await finishExtractEditing(plugin);
  assert.deepEqual(calls, ['closePopup(true)', 'closeFloat(float-1)']);
  assert.equal(session.get(extractEditorTargetKey), null);
});

test('with the focus on no Rem (the queue has it, or an open popup), nothing is let go of', async () => {
  const { plugin, calls } = fakePlugin(undefined);
  await finishExtractEditing(plugin);
  assert.deepEqual(calls, ['closeFloat(float-1)']);
});

test('the panel closes also when RemNote does not answer about the focus', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { plugin, calls } = fakePlugin(new Error('no answer'));
  await finishExtractEditing(plugin);
  assert.deepEqual(calls, ['closeFloat(float-1)']);
});

test('✓ Done under a card leaves a panel that shows another Rem', async () => {
  const { plugin, calls, session } = fakePlugin(undefined, 'another item');
  await finishExtractEditing(plugin, 'item');
  assert.deepEqual(calls, []);
  assert.deepEqual(session.get(extractEditorTargetKey), { remId: 'another item' });
});
