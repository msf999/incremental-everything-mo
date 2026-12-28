/** FORK-ONLY (2026-12-28): trackers that live on after a call RemNote refused, and jobs left in one place (track.ts). */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { trackAgain, trackJobs, untilAnswered } from './track';
console.error = () => undefined;

/**
 * `track` as the SDK (0.0.46) has it, which most stand-ins here do not copy: runs one after the other; what a run
 * depends on is noted only when RemNote has ANSWERED the call; after a run the listeners of everything not asked for in
 * it are taken away; and a body that throws leaves the mark "a run is under way" up for good.
 */
function sdk() {
  const store = new Map<string, unknown>();
  const refuse = { key: '', times: 0 };
  const listeners = new Map<string, Set<() => void>>();
  const getSession = async (key: string) => {
    await new Promise((r) => setTimeout(r, 1));
    if (key === refuse.key && refuse.times-- > 0) throw new Error('Plugin Error: refused');
    return store.get(key);
  };
  const setSession = async (key: string, value: unknown) => {
    if (refuse.key === `set ${key}` && refuse.times-- > 0) throw new Error('Plugin Error: refused');
    store.set(key, value);
    for (const wake of [...(listeners.get(key) ?? [])]) wake();
  };
  const track = (body: (rp: any) => Promise<void>) => {
    let running = false;
    let pending = false;
    let deps = new Set<string>();
    const run = async (): Promise<void> => {
      if (running) return void (pending = true);
      running = true;
      const asked = new Set<string>();
      await body({ storage: { getSession: async (key: string) => { const v = await getSession(key); asked.add(key); return v; } } });
      for (const key of deps) if (!asked.has(key)) listeners.get(key)?.delete(wake);
      for (const key of asked) (listeners.get(key) ?? listeners.set(key, new Set()).get(key)!).add(wake);
      deps = asked;
      running = false;
      if (pending) { pending = false; wake(); }
    };
    const wake = () => void run().catch(() => undefined);
    wake();
  };
  return { store, refuse, plugin: { storage: { getSession, setSession }, track } as any };
}
const pass = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('a tracker', () => {
  it('of the SDK is deaf after one refused read, whether its body throws or catches it', async () => {
    for (const body of [(read: () => Promise<unknown>) => read(), (read: () => Promise<unknown>) => read().catch(() => undefined)]) {
      const { plugin, refuse } = sdk();
      const seen: unknown[] = [];
      plugin.track(async (rp: any) => void seen.push(await body(() => rp.storage.getSession('k'))));
      await pass(20);
      Object.assign(refuse, { key: 'k', times: 1 });
      await plugin.storage.setSession('k', 1);
      await pass(20);
      await plugin.storage.setSession('k', 2);
      await pass(20);
      assert.equal(seen.includes(2), false); // the day this fails, lib/track.ts is not needed any more
    }
  });

  it('through trackAgain sees that change and the next ones', async () => {
    const { plugin, refuse } = sdk();
    const seen: unknown[] = [];
    trackAgain(plugin, 'test', async (rp) => void seen.push(await rp.storage.getSession('k')));
    await pass(20);
    Object.assign(refuse, { key: 'k', times: 1 });
    await plugin.storage.setSession('k', 1); // this one is refused
    await pass(400);
    await plugin.storage.setSession('k', 2);
    await pass(20);
    assert.deepEqual(seen, [undefined, 1, 2]);
  });

  it('goes on after its body has thrown, and `failed` puts right what was left half done', async () => {
    const { plugin } = sdk();
    let running = false;
    let left = 1;
    const saved: unknown[] = [];
    trackAgain(plugin, 'test', async (rp) => {
      const job = await rp.storage.getSession('job');
      if (!job || running) return;
      running = true;
      if (left-- > 0) throw new Error('Plugin Error: refused');
      saved.push(job);
      running = false;
    }, () => (running = false));
    await plugin.storage.setSession('job', 'a');
    await pass(400);
    await plugin.storage.setSession('job', 'b');
    await pass(20);
    assert.deepEqual(saved, ['a', 'b']);
  });
});

describe('jobs left in one place', () => {
  const start = async () => {
    const w = sdk();
    const done: string[] = [];
    trackJobs<string>(w.plugin, 'test', 'job', async (job) => {
      await pass(job === 'long' ? 200 : 5);
      if (job === 'bad') throw new Error('could not be done');
      done.push(job);
    });
    await pass(20);
    return { ...w, done, leave: (job: string) => w.plugin.storage.setSession('job', job) };
  };

  it('are all done, in their order, also those that come while a long one runs', async () => {
    const w = await start();
    for (const job of ['long', 'x', 'y', 'z']) {
      await w.leave(job);
      await pass(15);
    }
    await pass(400);
    assert.deepEqual([w.done, w.store.get('job')], [['long', 'x', 'y', 'z'], null]);
  });

  it('are done after one that failed, and after a refused call', async () => {
    const w = await start();
    await w.leave('bad');
    await pass(30);
    Object.assign(w.refuse, { key: 'set job', times: 0 });
    await w.leave('x');
    Object.assign(w.refuse, { key: 'set job', times: 1 }); // to take it out of its place
    await pass(400);
    await w.leave('y');
    await pass(50);
    assert.deepEqual(w.done, ['x', 'y']);
  });
});

describe('untilAnswered', () => {
  it('gives up after as many tries as it was told, with the last refusal', async () => {
    let n = 0;
    await assert.rejects(untilAnswered('test', async () => { throw new Error(`refusal ${++n}`); }, { tries: 2 }), /refusal 2/);
    assert.equal(await untilAnswered('test', async () => 'answered', { tries: 1 }), 'answered');
  });
});
