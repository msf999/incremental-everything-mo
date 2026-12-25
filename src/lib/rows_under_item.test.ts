/** FORK-ONLY (2026-12-26): what the queue's footer counts under an item (rows_under_item.ts). */
import { ns } from './sdk_test_fakes';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
const { rowsUnderItem } = require('./rows_under_item') as typeof import('./rows_under_item');

type Row = { id: string; parent: string; text: any[] };
const quoting = (id: string) => [{ i: 'q', _id: id }];

function world(rows: Row[]) {
  const asked = { definitions: 0, rows: 0 };
  const rem = (id: string, text: any[] = [id], parent = 'item'): any => ({
    _id: id, parent, text,
    isProperty: async () => (asked.definitions++, id.startsWith('property ')),
    isPowerupSlot: async () => false,
    getTagRems: async () => (asked.rows++, []),
    // The item carries a tag of the plugin's, so RemNote's own portal below it is known by its name.
    hasPowerup: async () => id === 'item',
    getSources: async () => [],
  });
  const plugin: any = ns({
    rem: ns({ findOne: async (id: string) => rem(id) }),
    richText: ns({
      normalize: async (t: any[]) => t,
      toString: async (t: any[]) => t.map((x) => (typeof x === 'string' ? x : '')).join(''),
    }),
    powerup: ns({ getPowerupSlotByCode: async () => ({ _id: 'a slot', text: ['Priority'] }) }),
  });
  const item = { ...rem('item'), getDescendants: async () => rows.map((r) => rem(r.id, r.text, r.parent)) };
  return { plugin, item, asked };
}
const ids = (list?: { _id: string }[]) => list?.map((r) => r._id);

describe('the lines of an item', () => {
  it('are counted without the properties of the tags on it', async () => {
    const w = world([
      { id: 'rating', parent: 'item', text: quoting('property Rating') },
      { id: 'year', parent: 'item', text: quoting('property Year') },
      { id: 'a line', parent: 'item', text: ['a line'] },
      { id: 'a line that quotes a Rem', parent: 'item', text: quoting('some Rem') },
      { id: 'below', parent: 'a line', text: ['below'] },
    ]);
    const rows = await rowsUnderItem(w.plugin, w.item, () => false);
    assert.deepEqual(ids(rows?.children), ['a line', 'a line that quotes a Rem']);
    assert.deepEqual(ids(rows?.descendants), ['a line', 'a line that quotes a Rem', 'below']);
  });

  it('do not include what hangs under a row that is not counted', async () => {
    const w = world([
      { id: 'portal', parent: 'item', text: ['query:', ...quoting('item')] },
      { id: 'in the portal', parent: 'portal', text: [] },
      { id: 'a line', parent: 'item', text: ['a line'] },
    ]);
    const rows = await rowsUnderItem(w.plugin, w.item, () => false);
    assert.deepEqual([ids(rows?.children), ids(rows?.descendants)], [['a line'], ['a line']]);
  });

  it('are not asked about any more once the item has left the screen', async () => {
    const w = world(Array.from({ length: 5000 }, (_, i) => ({ id: `line ${i}`, parent: 'item', text: [`line ${i}`] })));
    const rows = await rowsUnderItem(w.plugin, w.item, () => w.asked.rows >= 100);
    assert.ok(rows === null, 'it was counted to the end');
    assert.ok(w.asked.rows < 200, `asked about ${w.asked.rows} rows`);
  });

  it('a property is looked up once, not for every row', async () => {
    const w = world(Array.from({ length: 300 }, (_, i) => ({ id: `row ${i}`, parent: 'item', text: quoting('property Pages') })));
    assert.deepEqual(ids((await rowsUnderItem(w.plugin, w.item, () => false))?.descendants), []);
    assert.equal(w.asked.definitions, 1);
  });
});
