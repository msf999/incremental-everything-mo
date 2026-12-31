/** FORK-ONLY (2026-12-26): Opt+X on words, with the line changed while the extract is being made, words that stand twice in it, and calls that RemNote refuses (extract.ts). */
import { ns, quiet } from './sdk_test_fakes';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
const sdk = require('@remnote/plugin-sdk');
const { createExtract } = require('./extract') as typeof import('./extract');
import { allIncrementalRemKey, noticesKey, powerupCode } from './consts';
quiet();
sdk.RICH_TEXT_FORMATTING = { HIGHLIGHT: 'h' };

const plain = (t: any[]) => (t ?? []).map((x) => (typeof x === 'string' ? x : x.i === 'm' ? x.text : '')).join('');

/** A line as it is seen: marked words in brackets, a pin as a star. */
const seen = (t?: any[]) =>
  (t ?? []).map((x) => (typeof x === 'string' ? x : x.i === 'm' ? (x.h ? `[${x.text}]` : x.text) : x.pin ? '*' : `<${x.i}>`)).join('');
interface Case {
  line?: any[];
  back?: any[];
  words?: any[];
  /** As RemNote counts it: 2 for what is no text, and 2 between the front and the back. */
  start?: number;
  /** The Rem itself is selected instead, and is incremental already. */
  whole?: boolean;
  /** RemNote refuses a write: of a session key, or 'setText new', 'setParent new', 'setText line'; or 'the line read again'. */
  refuse?: string;
}

/** Extracts "beta" from "alpha beta gamma"; at the `at`-th call to RemNote the user changes the line to `typed`. */
async function run(at: number, typed = 'alpha beta gamma delta', dailyDoc = true, o: Case = {}) {
  const text = new Map<string, any[]>([['line', o.line ?? ['alpha beta gamma']]]);
  let back = o.back;
  const tags = new Map<string, Set<string>>(o.whole ? [['line', new Set([powerupCode])]] : []);
  const session = new Map<string, any>();
  let calls = 0;
  const refused = (what: string) => {
    if (what === o.refuse) throw new Error('Plugin Error: refused');
  };
  const tick = () => {
    if (++calls === at) text.set('line', [typed]);
  };
  const rem = (id: string): any => ({
    _id: id, parent: id === 'line' ? null : 'line', text: text.get(id), // as the SDK: a copy, as of now
    backText: id === 'line' ? back : undefined,
    setBackText: async (t: any[]) => void (back = t),
    hasPowerup: async (c: string) => (tick(), !!tags.get(id)?.has(c)),
    addPowerup: async (c: string) => (tick(), void tags.set(id, (tags.get(id) ?? new Set()).add(c))),
    removePowerup: async (c: string) => void tags.get(id)?.delete(c),
    remove: async () => void text.delete(id),
    setText: async (t: any[]) => (refused(`setText ${id}`), text.set(id, t), tick()),
    setParent: async () => (refused(`setParent ${id}`), tick()),
    getPowerupProperty: async () => '', getPowerupPropertyAsRichText: async () => [],
    setPowerupProperty: async () => tick(),
    getSources: async () => [], getTagRems: async () => [], getChildrenRem: async () => [],
  });
  const plugin: any = ns({
    rem: ns({
      findOne: async (id: string) => {
        if (id === 'line' && session.has(allIncrementalRemKey)) refused('the line read again'); // the extract is made
        return text.has(id) ? rem(id) : undefined;
      },
      findMany: async (ids: string[]) => ids.map(rem),
      createRem: async () => (text.set('new', []), rem('new')),
    }),
    richText: ns({ toString: async (t: any[]) => plain(t), rem: () => ({ value: async () => ['d'] }) }),
    date: ns({ getDailyDoc: async () => (dailyDoc ? { _id: 'd' } : undefined) }),
    window: ns({ getURL: async () => '/w/doc' }),
    kb: ns({ getCurrentKnowledgeBaseData: async () => ({ _id: 'kb' }) }),
    storage: ns({ getSession: async (k: string) => session.get(k), setSession: async (k: string, v: any) => (refused(k), void session.set(k, v)) }),
    settings: ns(), app: ns(), powerup: ns(),
  });
  const words = o.words ?? ['beta'];
  const start = o.start ?? 6;
  const selection: any = o.whole
    ? { type: sdk.SelectionType.Rem, remIds: ['line'] }
    : { type: sdk.SelectionType.Text, remId: 'line', richText: words, range: { start, end: start + words.reduce((n, x) => n + (plain([x]).length || 2), 0) }, isReverse: false };
  const made = await createExtract(plugin, { selection }).catch(() => undefined);
  const line = text.get('line')!;
  last = { front: seen(line), back: seen(back), said: (session.get(noticesKey) ?? []).map((n: any) => n.message), standsDown: !!session.get('plugin_operation_active') };
  return { line: plain(line), pinned: line.some((x: any) => x?.i === 'q'), extract: text.has('new'), made: !!made, calls };
}
/** More of what the last run left. */
let last: { front: string; back: string; said: string[]; standsDown: boolean };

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

  // 2026-12-28, the second review.
  for (const [what, o, front, back] of [
    ['the second of two', { line: ['the gap and the gap'], words: ['gap'], start: 16 }, 'the gap and the [gap]*', ''],
    ['the first of two', { line: ['the gap and the gap'], words: ['gap'], start: 4 }, 'the [gap]* and the gap', ''],
    ['the second, after a pin', { line: ['gap ', { i: 'q', _id: 'x', pin: true }, ' gap'], words: ['gap'], start: 7 }, 'gap * [gap]*', ''],
    ['the back, where the front has them too', { line: ['gap width'], back: ['the gap'], words: ['gap'], start: 15 }, 'gap width', 'the [gap]*'],
    ['the front, where the back has them too', { line: ['gap width'], back: ['the gap'], words: ['gap'], start: 0 }, '[gap]* width', 'the gap'],
  ] as [string, Case, string, string][]) {
    it(`marks the words that were selected: ${what}`, async () => {
      await run(-1, '', true, o);
      assert.deepEqual([last.front, last.back], [front, back]);
    });
  }

  // 2026-12-30, the third review; RemNote was seen to give 7 to 9 for a formula at 7.
  const formula = { i: 'x', text: 'E=mc^2' }, picture = { i: 'i', url: 'u' }, reference = { i: 'q', _id: 'r' };
  for (const [what, o, front, back] of [
    ['a formula', { line: ['energy ', formula, ' of mass'], words: [formula], start: 7 }, 'energy <x>* of mass', ''],
    ['the second of two pictures', { line: ['see ', picture, ' and ', picture, ' here'], words: [picture], start: 11 }, 'see <i> and <i>* here', ''],
    ['a reference', { line: ['see ', reference, ' here'], words: [reference], start: 4 }, 'see <q>* here', ''],
    ['a formula that is the whole line', { line: [formula], words: [formula], start: 0 }, '<x>*', ''],
    ['a formula on the back', { line: ['gap'], back: ['is ', formula], words: [formula], start: 8 }, 'gap', 'is <x>*'],
    ['a formula among words, with them', { line: ['energy ', formula, ' of mass'], words: ['energy ', formula, ' of'], start: 0 }, '[energy ]<x>[ of]* mass', ''],
    // 2026-12-31, the fourth review.
    ['words, then a formula', { line: ['the energy ', formula, ' of mass'], words: ['energy ', formula], start: 4 }, 'the [energy ]<x>* of mass', ''],
    ['… as RemNote gives them', { line: ['the energy ', formula, ' of mass'], words: [{ i: 'm', text: 'energy ', elementId: '1' }, { ...formula, elementId: '2' }], start: 4 }, 'the [energy ]<x>* of mass', ''],
    ['a formula and the space behind it', { line: ['the energy ', formula, ' of mass'], words: [formula, ' '], start: 11 }, 'the energy <x>[ ]*of mass', ''],
    ['two formulas with a space between', { line: ['a ', formula, ' ', formula, ' c d'], words: [formula, ' ', formula], start: 2 }, 'a <x>[ ]<x>* c d', ''],
  ] as [string, Case, string, string][]) {
    it(`has its pin right behind what was selected: ${what}`, async () => {
      await run(-1, '', true, o);
      assert.deepEqual([last.front, last.back], [front, back]);
    });
  }

  it('is kept when only the plugin’s own list could not be written', async () => {
    const { calls, ...end } = await run(-1, '', true, { refuse: allIncrementalRemKey });
    assert.deepEqual([end, last.said], [{ line: 'alpha beta gamma', pinned: true, extract: true, made: true }, []]);
  });

  for (const refuse of ['setText new', 'setParent new']) {
    it(`that RemNote refuses while it is made (${refuse}) is taken away again, and that is said`, async () => {
      const { calls, ...end } = await run(-1, '', true, { refuse });
      assert.deepEqual(end, { line: 'alpha beta gamma', pinned: false, extract: false, made: false });
      assert.deepEqual(last.said, ['The extract could not be made. Please try again.']);
    });
  }

  it('whose words could not be marked is kept, and that is said', async () => {
    const { calls, ...end } = await run(-1, '', true, { refuse: 'setText line' });
    assert.deepEqual([end.extract, end.made, end.pinned, last.said.length], [true, true, false, 1]);
  });

  it('… nor when its line cannot be read again for that', async () => {
    const { calls, ...end } = await run(-1, '', true, { refuse: 'the line read again' });
    assert.deepEqual([end.extract, end.made, end.pinned, last.said.length], [true, true, false, 1]);
  });

  it('of a Rem that is incremental already leaves the change listener on', async () => {
    await run(-1, '', true, { whole: true });
    assert.equal(last.standsDown, false);
  });
});
