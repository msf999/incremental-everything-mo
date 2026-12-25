/** FORK-ONLY (2026-12-26): Opt+X on words, with the line changed while the extract is being made (extract.ts). */
import { ns, quiet } from './sdk_test_fakes';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
const sdk = require('@remnote/plugin-sdk');
const { createExtract } = require('./extract') as typeof import('./extract');
quiet();

const plain = (t: any[]) => (t ?? []).map((x) => (typeof x === 'string' ? x : x.i === 'm' ? x.text : '')).join('');

/** Extracts "beta" from "alpha beta gamma"; at the `at`-th call to RemNote the user changes the line to `typed`. */
async function run(at: number, typed = 'alpha beta gamma delta', dailyDoc = true) {
  const text = new Map<string, any[]>([['line', ['alpha beta gamma']]]);
  const tags = new Map<string, Set<string>>();
  let calls = 0;
  const tick = () => {
    if (++calls === at) text.set('line', [typed]);
  };
  const rem = (id: string): any => ({
    _id: id, parent: id === 'line' ? null : 'line', text: text.get(id), // as the SDK: a copy, as of now
    hasPowerup: async (c: string) => (tick(), !!tags.get(id)?.has(c)),
    addPowerup: async (c: string) => (tick(), void tags.set(id, (tags.get(id) ?? new Set()).add(c))),
    removePowerup: async (c: string) => void tags.get(id)?.delete(c),
    remove: async () => void text.delete(id),
    setText: async (t: any[]) => (text.set(id, t), tick()),
    setParent: async () => tick(),
    getPowerupProperty: async () => '', getPowerupPropertyAsRichText: async () => [],
    setPowerupProperty: async () => tick(),
    getSources: async () => [], getTagRems: async () => [], getChildrenRem: async () => [],
  });
  const plugin: any = ns({
    rem: ns({
      findOne: async (id: string) => (text.has(id) ? rem(id) : undefined),
      createRem: async () => (text.set('new', []), rem('new')),
    }),
    richText: ns({ toString: async (t: any[]) => plain(t), rem: () => ({ value: async () => ['d'] }) }),
    date: ns({ getDailyDoc: async () => (dailyDoc ? { _id: 'd' } : undefined) }),
    window: ns({ getURL: async () => '/w/doc' }),
    kb: ns({ getCurrentKnowledgeBaseData: async () => ({ _id: 'kb' }) }),
    storage: ns(), settings: ns(), app: ns(), powerup: ns(),
  });
  const made = await createExtract(plugin, {
    selection: { type: sdk.SelectionType.Text, remId: 'line', richText: ['beta'], range: { start: 6, end: 10 }, isReverse: false } as any,
  });
  const line = text.get('line')!;
  return { line: plain(line), pinned: line.some((x: any) => x?.i === 'q'), extract: text.has('new'), made: !!made, calls };
}

describe('an extract', () => {
  it('leaves the line its words and marks them', async () => {
    const { calls, ...end } = await run(-1);
    assert.deepEqual(end, { line: 'alpha beta gamma', pinned: true, extract: true, made: true });
  });

  it('does not undo what is typed in the line while it is made', async () => {
    const total = (await run(-1)).calls - 1;
    const lost: number[] = [];
    for (let i = 1; i <= total; i++) if ((await run(i)).line !== 'alpha beta gamma delta') lost.push(i);
    // One read and one write have to lie side by side: what falls between those two is lost.
    assert.ok(lost.length <= 1, `lost at ${lost.length} of ${total} moments: ${lost}`);
  });

  it('marks nothing in the line when its words have been changed meanwhile', async () => {
    const { calls, ...end } = await run(3, 'alpha be');
    assert.deepEqual(end, { line: 'alpha be', pinned: false, extract: true, made: true });
  });

  it('that cannot be made incremental is taken away again, and the line is left alone', async () => {
    const { calls, ...end } = await run(-1, '', false);
    assert.deepEqual(end, { line: 'alpha beta gamma', pinned: false, extract: false, made: false });
  });
});
