/**
 * Which rows under an Incremental Rem are its properties, not its children (powerupSlotFilter.ts).
 * Fork-only; run with upstream's tests.
 */
import './sdk_test_env';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

// What the module reads from the SDK and upstream's stand-in for it does not carry. Set before the
// module is loaded, hence require().
const sdk = require('@remnote/plugin-sdk');
sdk.PowerupSlotCodeMap = { ...sdk.PowerupSlotCodeMap };
sdk.BuiltInPowerupCodes = { ...sdk.BuiltInPowerupCodes };
const { getChildrenExcludingSlots, getDescendantsExcludingSlots } =
  require('./powerupSlotFilter') as typeof import('./powerupSlotFilter');

/** What register/powerups.tsx registers for the Incremental powerup as rows below the Rem. */
const VISIBLE_SLOTS: Record<string, string> = {
  priority: 'Priority',
  nextRepDate: 'Next Rep Date',
  firstAdded: 'First Added',
  rotation: 'Rotation',
};

/** `tagged`: the property rows carry their slot as a tag; without it only their names give them away. */
function knowledgeBase(tagged: boolean) {
  const slots = Object.entries(VISIBLE_SLOTS).map(([code, name]) => ({ _id: `slot-${code}`, code, name }));
  const line = (id: string, text: string, tag?: string): any => ({
    _id: id,
    text: [text],
    parent: 'item',
    getTagRems: async () => (tag ? [{ _id: tag }] : []),
    hasPowerup: async () => false,
    isPowerupProperty: async () => {
      throw new Error('isPowerupProperty is deprecated');
    },
    isPowerupSlot: async () => false,
  });
  const children = [
    ...slots.map((s) => line(`row-${s.code}`, s.name, tagged ? s._id : undefined)),
    line('own', 'a line of the item'),
  ];
  const item: any = {
    _id: 'item',
    text: ['item'],
    hasPowerup: async (code: string) => code === 'incremental',
    getChildrenRem: async () => children,
    getDescendants: async () => children,
    getTagRems: async () => [],
  };
  const plugin: any = {
    rem: { findOne: async (id: string) => (id === 'item' ? item : children.find((c) => c._id === id)) },
    richText: { toString: async (t: unknown[]) => t.join('') },
    powerup: {
      getPowerupByCode: async () => undefined,
      getPowerupSlotByCode: async (powerup: string, code: string) => {
        const slot = powerup === 'incremental' ? slots.find((s) => s.code === code) : undefined;
        if (!slot) throw new Error('getPowerupSlotByCode only supports visible plugin powerup slots');
        return { _id: slot._id, text: [slot.name] };
      },
    },
  };
  return { plugin, item };
}

describe('the rows of an Incremental Rem', () => {
  for (const tagged of [true, false]) {
    it(`every property is left out, a line of its own is kept (${tagged ? 'by tag' : 'by name'})`, async () => {
      const { plugin, item } = knowledgeBase(tagged);
      const ids = (list: { _id: string }[]) => list.map((r) => r._id);
      assert.deepEqual(ids(await getChildrenExcludingSlots(plugin, item)), ['own']);
      assert.deepEqual(ids(await getDescendantsExcludingSlots(plugin, item)), ['own']);
    });
  }
});
