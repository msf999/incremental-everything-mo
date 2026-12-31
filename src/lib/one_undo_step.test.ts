/** FORK-ONLY (2026-12-30): several writes as one step of RemNote's undo (one_undo_step.ts). Run with upstream's tests. */
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { asOneUndoStep } from './one_undo_step';

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const never = new Promise<never>(() => {});
/** RemNote's side: `transaction` is given the code to call back. */
const remNote = (transaction: (code: () => Promise<unknown>) => Promise<unknown>) => ({ app: { transaction } }) as any;
/** Writes that take a while and say how often, and when, they were carried out. */
const work = (open: () => boolean, fails?: Error) => {
  const runs: boolean[] = [];
  return { runs, writes: async () => { runs.push(open()); await pause(20); if (fails) throw fails; return 'done'; } };
};

describe('several writes as one undo step', () => {
  it('are carried out once, inside what RemNote takes for one, and answer what they answer', async () => {
    let open = false;
    const w = work(() => open);
    const plugin = remNote(async (code) => { open = true; await code(); open = false; });
    assert.equal(await asOneUndoStep(plugin, w.writes), 'done');
    assert.deepEqual([w.runs, open], [[true], false]);
  });

  it('throw what they throw, but not into RemNote, which would leave the call without an answer', async () => {
    let ended = '';
    const w = work(() => true, new Error('refused'));
    const plugin = remNote(async (code) => void (await code().then(() => (ended = 'well'), () => (ended = 'with an error; no answer'))));
    await assert.rejects(asOneUndoStep(plugin, w.writes), /refused/);
    assert.deepEqual([w.runs.length, ended], [1, 'well']);
  });

  it('are carried out all the same when RemNote refuses the call, or answers without having called back', async () => {
    for (const transaction of [async () => { throw new Error('unknown method'); }, async () => undefined]) {
      const w = work(() => false);
      assert.equal(await asOneUndoStep(remNote(transaction), w.writes), 'done');
      assert.equal(w.runs.length, 1);
    }
  });

  it('are carried out after two seconds when RemNote does nothing, and not again when it calls back late', async () => {
    const w = work(() => false);
    let late: () => Promise<unknown> = async () => undefined;
    const plugin = remNote((code) => ((late = code), never));
    const from = Date.now();
    assert.equal(await asOneUndoStep(plugin, w.writes), 'done');
    assert.ok(Date.now() - from < 3000);
    await late();
    assert.equal(w.runs.length, 1);
  });

  it('close the step after ten seconds although one of them is not answered, and answer when it is (2026-12-31)', async () => {
    mock.timers.enable({ apis: ['setTimeout'] } as any); // Node 22's form; the types here are older
    try {
      let open = false, last = (_: unknown) => {};
      const plugin = remNote(async (code) => { open = true; await code(); open = false; });
      let answer: string | undefined;
      void asOneUndoStep(plugin, async () => { await new Promise((r) => (last = r)); return 'done'; }).then((a) => (answer = a));
      const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
      const after = async (ms: number) => { mock.timers.tick(ms); await settle(); return [open, answer]; };
      await settle();
      assert.deepEqual(await after(9900), [true, undefined]);
      assert.deepEqual(await after(200), [false, undefined]);
      last(undefined);
      await settle();
      assert.deepEqual([open, answer], [false, 'done']);
    } finally {
      mock.timers.reset();
    }
  });

  it('do not wait for an answer that never comes after they are done', async () => {
    const w = work(() => true);
    const plugin = remNote(async (code) => { await code(); return never; });
    assert.equal(await asOneUndoStep(plugin, w.writes), 'done');
    assert.equal(w.runs.length, 1);
  });
});
