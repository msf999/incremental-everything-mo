/** FORK-ONLY (2026-12-23): Rems tagged #Incremental by hand (hand_tagged.ts). Run with upstream's tests. */
import './sdk_test_env';
import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { allIncrementalRemKey, dismissedPowerupCode, ieSettingsValuesKey, powerupCode } from './consts';
import type { IncrementalRem } from './incremental_rem/types';
import { OPERATION_ACTIVE_KEY } from './operation_suppression';

const { fillIn, fillInAll, forgetHandTagged, noteHandTagged, readHandTagged } = require('./hand_tagged') as typeof import('./hand_tagged');

const DAY = 86400000;
const NAMES: Record<string, string> = { priority: 'Priority', nextRepDate: 'Next Rep Date', rotation: 'Rotation', firstAdded: 'First Added' };
type Fake = { _id: string; parent: string | null; text: any[]; backText?: any[]; tags: Set<string>; values: Map<string, any[]>; unreadable?: boolean };

let rems: Map<string, Fake>;
let session: Map<string, unknown>;
let synced: Map<string, unknown>;
const day = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

/** A Rem as the SDK gives it: a visible property is a row under it, the History one is not. */
const sdkRem = (r: Fake): any => ({
  _id: r._id,
  parent: r.parent,
  text: r.text,
  backText: r.backText,
  hasPowerup: async (code: string) => r.tags.has(code),
  addPowerup: async (code: string) => void r.tags.add(code),
  removePowerup: async (code: string) => void r.tags.delete(code),
  getPowerupPropertyAsRichText: async (_code: string, slot: string) => (r.unreadable ? [] : r.values.get(slot) ?? []),
  getPowerupProperty: async (_code: string, slot: string) =>
    slot === 'Date' ? r._id.slice(4) : r.unreadable ? '' : r.values.get(slot)?.[0] ?? '',
  setPowerupProperty: async (_code: string, slot: string, value: any[]) => {
    r.values.set(slot, value);
    if (NAMES[slot]) add(`${r._id}/${slot}`, r._id, { text: [{ i: 'q', _id: `slot ${slot}` }], backText: value });
  },
  getChildrenRem: async () => [...rems.values()].filter((c) => c.parent === r._id).map(sdkRem),
  getSources: async () => [],
  getTagRems: async () => [],
  getParentRem: async () => (r.parent ? sdkRem(rems.get(r.parent)!) : undefined),
});
function add(id: string, parent: string | null, over: Partial<Fake> = {}): Fake {
  const rem = { _id: id, parent, text: [id], tags: new Set<string>(), values: new Map(), ...over };
  rems.set(id, rem);
  return rem;
}
const pasted = (id: string, parent: string | null, over: Partial<Fake> = {}) => add(id, parent, { tags: new Set([powerupCode]), ...over });

const plugin: any = {
  rem: {
    findOne: async (id: string) => (rems.has(id) ? sdkRem(rems.get(id)!) : undefined),
    findMany: async (ids: string[]) => ids.filter((id) => rems.has(id)).map((id) => sdkRem(rems.get(id)!)),
  },
  powerup: {
    getPowerupByCode: async (code: string) => ({ _id: `tag ${code}`, taggedRem: async () => [...rems.values()].filter((r) => r.tags.has(code)).map(sdkRem) }),
  },
  richText: {
    toString: async (text: any[]) => text.filter((t) => typeof t === 'string').join(''),
    rem: (rem: { _id: string }) => ({ value: async () => [{ i: 'q', _id: rem._id }] }),
  },
  date: {
    getDailyDoc: async (date: Date) => sdkRem(rems.get(`day ${day(date)}`) ?? add(`day ${day(date)}`, null)),
  },
  kb: { getCurrentKnowledgeBaseData: async () => ({ _id: 'kb' }) },
  storage: {
    getSession: async (k: string) => session.get(k),
    setSession: async (k: string, v: unknown) => void session.set(k, v),
    getSynced: async (k: string) => synced.get(k),
    setSynced: async (k: string, v: unknown) => void synced.set(k, v),
    getLocal: async () => undefined,
    setLocal: async () => undefined,
  },
  app: { toast: async () => undefined },
};
const text = (id: string, slot: string) => rems.get(id)!.values.get(slot)?.[0];
const cached = (id: string) => (session.get(allIncrementalRemKey) as IncrementalRem[]).find((r) => r.remId === id);

describe('a Rem tagged #Incremental by hand', () => {
  beforeEach(() => {
    rems = new Map();
    session = new Map([[allIncrementalRemKey, []]]);
    synced = new Map([[ieSettingsValuesKey, { 'default-priority': 40 }]]);
    for (const slot of Object.keys(NAMES)) add(`slot ${slot}`, `tag ${powerupCode}`, { text: [NAMES[slot]] });
    add('paper', null, {
      tags: new Set([powerupCode]),
      values: new Map([['priority', ['23']], ['rotation', ['every 2 weeks']], ['History', []], ['nextRepDate', [{ i: 'q', _id: 'day 2026-12-30' }]]]),
    });
    add('day 2026-12-30', null);
    add('section', 'paper');
  });

  it('gets the priority and the rotation of the nearest incremental ancestor, its dates and a history', async () => {
    pasted('a', 'section');
    assert.deepEqual(await fillIn(plugin, ['a']), { filled: 1, failed: 0 });
    assert.equal(text('a', 'priority'), '23');
    assert.equal(text('a', 'rotation'), 'every 2 weeks');
    assert.equal(text('a', 'firstAdded')._id, `day ${day(new Date())}`);
    assert.match(text('a', 'nextRepDate')._id, /^day /);
    const entry = cached('a')!;
    assert.equal(entry.priority, 23);
    assert.equal(entry.rotation, 'every 2 weeks');
    assert.deepEqual(entry.history?.map((h) => h.eventType), ['madeIncremental']);
    assert.equal(session.get(OPERATION_ACTIVE_KEY), false);
  });

  it('gets the defaults where no ancestor is incremental', async () => {
    add('note', null);
    pasted('b', 'note');
    await fillIn(plugin, ['b']);
    assert.deepEqual([text('b', 'priority'), text('b', 'rotation')], ['40', 'Default']);
  });

  it('inherits from an ancestor tagged in the same paste, whatever the order they are seen in', async () => {
    pasted('child', 'parent');
    pasted('parent', 'section');
    await fillIn(plugin, ['child', 'parent']);
    assert.deepEqual([text('parent', 'rotation'), text('child', 'rotation')], ['every 2 weeks', 'every 2 weeks']);
    assert.deepEqual([text('parent', 'priority'), text('child', 'priority')], ['23', '23']);
  });

  it('keeps a priority or a rotation that was written with it', async () => {
    pasted('c', 'section', { values: new Map([['priority', ['7']]]) });
    pasted('d', 'section', { values: new Map([['rotation', ['daily']]]) });
    await fillIn(plugin, ['c', 'd']);
    assert.deepEqual([text('c', 'priority'), text('c', 'rotation')], ['7', 'every 2 weeks']);
    assert.deepEqual([text('d', 'priority'), text('d', 'rotation')], ['23', 'daily']);
  });

  it('takes back the history of a Rem that was dismissed before', async () => {
    const old = JSON.stringify([{ date: Date.now() - 30 * DAY, scheduled: Date.now() - 31 * DAY }]);
    pasted('e', 'section', { tags: new Set([powerupCode, dismissedPowerupCode]) });
    const rem = rems.get('e')!;
    // The two powerups keep their histories apart; the fake's slots are named alike.
    const real = sdkRem(rem);
    const spy = { ...real, getPowerupProperty: async (code: string, slot: string) => (code === dismissedPowerupCode && /history/i.test(slot) ? old : real.getPowerupProperty(code, slot)) };
    const findMany = plugin.rem.findMany;
    plugin.rem.findMany = async () => [spy];
    await fillIn(plugin, ['e']);
    plugin.rem.findMany = findMany;
    assert.equal(rem.tags.has(dismissedPowerupCode), false);
    assert.equal(cached('e')?.history?.length, 2);
  });

  it('leaves every other Rem alone', async () => {
    // Untagged; with a date but no history (made before there was one); with rows that cannot be read.
    add('plain', 'section');
    pasted('old', 'section', { values: new Map([['nextRepDate', [{ i: 'q', _id: 'day 2026-12-30' }]]]) });
    pasted('damaged', 'section', { unreadable: true });
    add('row', 'damaged', { text: [{ i: 'q', _id: 'slot priority' }], backText: ['12'] });
    for (const id of ['plain', 'old', 'damaged']) assert.equal(await readHandTagged(plugin, sdkRem(rems.get(id)!)), null, id);
    assert.deepEqual(await fillIn(plugin, ['plain', 'old', 'damaged', 'gone']), { filled: 0, failed: 0 });
    assert.equal(session.has(OPERATION_ACTIVE_KEY), false);
  });

  it('from before is found by the command, which leaves the others alone and finds nothing the second time', async () => {
    pasted('g', 'section');
    pasted('h', 'g', { values: new Map([['priority', ['7']]]) });
    pasted('old', 'section', { values: new Map([['nextRepDate', [{ i: 'q', _id: 'day 2026-12-30' }]]]) });
    assert.deepEqual(await fillInAll(plugin), { filled: 2, failed: 0 });
    assert.deepEqual([text('g', 'priority'), text('h', 'priority')], ['23', '7']);
    assert.equal(text('old', 'priority'), undefined);
    assert.equal(cached('old'), undefined);
    assert.deepEqual(await fillInAll(plugin), { filled: 0, failed: 0 });
  });

  it('that cannot be written is counted, and the command goes on with the next one', async () => {
    pasted('i', 'section');
    pasted('j', 'section');
    const findMany = plugin.rem.findMany;
    plugin.rem.findMany = async (ids: string[]) =>
      (await findMany(ids)).map((rem: any) => (rem._id === 'i' ? { ...rem, setPowerupProperty: async () => Promise.reject(new Error('no')) } : rem));
    const say = console.error;
    console.error = () => undefined;
    try {
      assert.deepEqual(await fillInAll(plugin), { filled: 1, failed: 1 });
    } finally {
      console.error = say;
      plugin.rem.findMany = findMany;
    }
    assert.equal(text('j', 'priority'), '23');
    assert.equal(session.get(OPERATION_ACTIVE_KEY), false);
  });

  it('is filled in once it has settled, after another job of the plugin, and only once', async () => {
    const real = global.setTimeout;
    const run = async (ms = 40) => new Promise((r) => real(r, ms));
    (global as any).setTimeout = (fn: () => void) => real(fn, 1);
    try {
      pasted('f', 'section');
      session.set(OPERATION_ACTIVE_KEY, Date.now() + 60_000); // the other job is at work …
      noteHandTagged(plugin, 'f');
      // Shorter than its 30 tries, which take 1 ms each here: after them a flag left behind stops nothing.
      await run(10);
      assert.equal(text('f', 'priority'), undefined);
      session.set(OPERATION_ACTIVE_KEY, false); // … and done
      for (let i = 0; i < 200 && text('f', 'priority') === undefined; i++) await run(10);
      await run();
      assert.equal(text('f', 'priority'), '23');
      // Undone by the user: it stays undone.
      rems.get('f')!.values.clear();
      for (const id of [...rems.keys()]) if (id.startsWith('f/')) rems.delete(id);
      noteHandTagged(plugin, 'f');
      await run();
      assert.equal(text('f', 'priority'), undefined);
      // The tag taken off and put on once more is a new start (2026-12-26).
      forgetHandTagged('f');
      noteHandTagged(plugin, 'f');
      for (let i = 0; i < 200 && text('f', 'priority') === undefined; i++) await run(10);
      await run();
      assert.equal(text('f', 'priority'), '23');
    } finally {
      global.setTimeout = real;
    }
  });

  it('is filled in although another tag gives it a property called Priority', async () => {
    pasted('t', 'section');
    // A to-do tag of the user's own, with a property "Priority" that has a value on this Rem.
    add('todo priority', 'tag todo', { text: ['Priority'] });
    add('t/todo', 't', { text: [{ i: 'q', _id: 'todo priority' }], backText: ['High'] });
    assert.deepEqual(await fillIn(plugin, ['t']), { filled: 1, failed: 0 });
    assert.equal(text('t', 'priority'), '23');
  });

  it('is tried again later when RemNote gave no daily document', async () => {
    pasted('n', 'section');
    const getDailyDoc = plugin.date.getDailyDoc;
    const say = [console.warn, console.error];
    console.warn = console.error = () => undefined;
    plugin.date.getDailyDoc = async () => undefined;
    try {
      assert.deepEqual(await fillIn(plugin, ['n']), { filled: 0, failed: 1 });
    } finally {
      plugin.date.getDailyDoc = getDailyDoc;
      [console.warn, console.error] = say;
    }
    // By the next change of the Rem, not only by the command below (2026-12-28).
    const real = global.setTimeout;
    (global as any).setTimeout = (fn: () => void) => real(fn, 1);
    try {
      noteHandTagged(plugin, 'n');
      for (let i = 0; i < 200 && text('n', 'priority') === undefined; i++) await new Promise((r) => real(r, 10));
      await new Promise((r) => real(r, 40));
    } finally {
      global.setTimeout = real;
    }
    assert.equal(text('n', 'priority'), '23');
    rems.get('n')!.values.clear();
    for (const id of [...rems.keys()]) if (id.startsWith('n/')) rems.delete(id);
    assert.equal(text('n', 'priority'), undefined);
    assert.deepEqual(await fillInAll(plugin), { filled: 1, failed: 0 });
    assert.equal(text('n', 'priority'), '23');
  });
});
