/**
 * FORK-ONLY (2026-12-30): the card with the plugin's notices ("Not saved" above all) comes up also after RemNote has refused
 * a call of the frame that opens it (lib/notice.ts, registerNoticeHost). On the stand-in of sdk_test_queue.ts, on its clock.
 */
import { makeWorld, pass } from './sdk_test_queue';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { noticesKey } from './consts';
const { registerNoticeHost, sayNotSaved, dismissNotices } = require('./notice') as typeof import('./notice');
console.error = () => undefined;

const start = async (refuse?: string, nth = 1) => {
  const w = makeWorld({ items: [], docs: {} });
  let n = 0;
  const refused = (call: string) => call === refuse && ++n === nth;
  w.refuse = refused;
  const open = new Set<string>();
  Object.assign(w.plugin.window, {
    openFloatingWidget: async () => {
      if (refused('open the card')) throw new Error('Plugin Error: refused');
      open.add(`card ${n}`);
      return `card ${n}`;
    },
    isFloatingWidgetOpen: async (id: string) => open.has(id),
    closeFloatingWidget: async (id: string) => void open.delete(id),
  });
  registerNoticeHost(w.plugin);
  await pass(500);
  return { ...w, up: () => open.size };
};

describe('the card with the notices', () => {
  for (const [what, nth] of [[undefined, 1], ['get ' + noticesKey, 1], ['get ' + noticesKey, 2], ['open the card', 1]] as [string | undefined, number][])
    it(`comes up, and goes with the last of them${what ? `, also when RemNote refuses “${what}”, call no. ${nth}` : ''}`, async () => {
      const w = await start(what, nth);
      void sayNotSaved(w.plugin, 'This review could not be saved.');
      await pass(3000);
      assert.equal(w.up(), 1);
      void dismissNotices(w.plugin);
      await pass(3000);
      assert.equal(w.up(), 0);
    });
});
