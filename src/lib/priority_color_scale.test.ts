/** FORK-ONLY (2026-12-23): the saved colour map belongs to one knowledge base (UPSTREAM_ISSUES #36). */
import './sdk_test_env';
import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { allIncrementalRemSlimKey, priorityColorScaleKey } from './consts';
import { readPriorityColorScale, refreshPriorityColorScale, restorePriorityColorScale } from './priority_color_scale';

/** What the device keeps, whichever knowledge base is open, and what lives as long as the page. */
let device: Map<string, unknown>;
let page: Map<string, unknown>;
let open: string | undefined;
const plugin = {
  kb: { getCurrentKnowledgeBaseData: async () => (open ? { _id: open } : undefined) },
  storage: {
    getSession: async (key: string) => page.get(key),
    setSession: async (key: string, value: unknown) => void page.set(key, value),
    getLocal: async (key: string) => device.get(key),
    setLocal: async (key: string, value: unknown) => void device.set(key, value),
  },
} as any;

/** Opening a knowledge base reloads the page; the plugin then starts with an empty session. */
const switchTo = async (kbId: string | undefined) => {
  open = kbId;
  page = new Map();
  await restorePriorityColorScale(plugin);
  return readPriorityColorScale(plugin);
};
const loaded = async (priorities: number[]) => {
  page.set(allIncrementalRemSlimKey, priorities.map((priority) => ({ priority })));
  return refreshPriorityColorScale(plugin);
};
const many = (from: number) => Array.from({ length: 40 }, (_, i) => from + i);

describe('The colours saved for the next start', () => {
  beforeEach(() => {
    device = new Map();
  });

  it('come back in the knowledge base they were made in', async () => {
    await switchTo('one');
    const map = await loaded(many(0));
    assert.equal(map?.length, 101);
    assert.deepEqual(await switchTo('one'), map);
  });

  it('are not used in another one', async () => {
    await switchTo('one');
    await loaded(many(0));
    assert.equal(await switchTo('two'), null);
  });

  it('are not used in one too small to have its own, not even after it has loaded', async () => {
    await switchTo('one');
    await loaded(many(0));
    await switchTo('small');
    assert.equal(await loaded([5, 50]), null);
    assert.equal(page.get(priorityColorScaleKey), undefined);
  });

  it('are kept apart: a map made in one does not replace the other', async () => {
    await switchTo('one');
    const one = await loaded(many(0));
    await switchTo('two');
    const two = await loaded(many(50));
    assert.notDeepEqual(one, two);
    assert.deepEqual(await switchTo('one'), one);
    assert.deepEqual(await switchTo('two'), two);
  });

  it('are left alone when RemNote does not say which one is open; the colours of this visit still come', async () => {
    assert.equal(await switchTo(undefined), null);
    assert.equal((await loaded(many(0)))?.length, 101);
    assert.equal(device.size, 0);
  });

  it('stay when only the plugin restarts', async () => {
    await switchTo('one');
    const map = await loaded(many(0));
    device.clear();
    await restorePriorityColorScale(plugin);
    assert.deepEqual(await readPriorityColorScale(plugin), map);
  });
});
