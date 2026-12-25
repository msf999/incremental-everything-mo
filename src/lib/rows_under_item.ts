// lib/rows_under_item.ts
// FORK-ONLY (2026-12-26). What the queue's footer counts under an item: its lines, not its properties.
//
// upstream's filter (powerupSlotFilter.ts) knows the properties of powerups. Those of the user's own tags are rows
// as well ("Rating: 5" under a Rem tagged #Paper), and an item with nothing under it had "2 direct children".
import type { PluginRem, RNPlugin } from '@remnote/plugin-sdk';
import { getAllPowerupSlotIds, isPowerupSlotChild } from './powerupSlotFilter';

const BATCH = 50;

/** Whether a Rem is the definition of a property; asked once for each. */
const definitions = new Map<string, Promise<boolean>>();

/** A property's row: its text is one reference, to the property. */
async function isPropertyRow(plugin: RNPlugin, row: PluginRem): Promise<boolean> {
  const text = row.text as unknown[] | undefined;
  const key = text?.length === 1 ? (text[0] as { i?: string; _id?: string } | null) : null;
  if (key?.i !== 'q' || !key._id) return false;
  let answer = definitions.get(key._id);
  if (!answer) {
    const id = key._id;
    answer = plugin.rem.findOne(id).then((rem) => !!rem && rem.isProperty());
    // A question that got no answer is asked again next time.
    answer.catch(() => definitions.delete(id));
    definitions.set(id, answer);
  }
  return answer.catch(() => false);
}

/**
 * The item's own lines: the ones right under it, and all of them. `stopped` is asked between batches, so that a big
 * item that has left the screen does not go on being counted in front of the next one; the answer is then null.
 */
export async function rowsUnderItem(
  plugin: RNPlugin,
  item: PluginRem,
  stopped: () => boolean
): Promise<{ children: PluginRem[]; descendants: PluginRem[] } | null> {
  await getAllPowerupSlotIds(plugin);
  const rows = await item.getDescendants();
  const notLines = new Set<string>();
  for (let i = 0; i < rows.length; i += BATCH) {
    if (stopped()) return null;
    const batch = rows.slice(i, i + BATCH);
    const properties = await Promise.all(
      batch.map(async (row) => (await isPropertyRow(plugin, row)) || isPowerupSlotChild(plugin, row))
    );
    batch.forEach((row, k) => {
      if (properties[k]) notLines.add(row._id);
    });
  }
  // What hangs under such a row is no line either: RemNote's own search portal, which a quoted Rem gets as a
  // row ("query:…"), holds an empty Rem.
  const parentOf = new Map(rows.map((row) => [row._id, row.parent]));
  const isLine = (row: PluginRem) => {
    for (let id: string | null | undefined = row._id; id && id !== item._id; id = parentOf.get(id)) {
      if (notLines.has(id)) return false;
    }
    return true;
  };
  const descendants = rows.filter(isLine);
  return { children: descendants.filter((row) => row.parent === item._id), descendants };
}
