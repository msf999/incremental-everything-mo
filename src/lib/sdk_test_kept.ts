/**
 * FORK-ONLY (2026-12-30), test-only: a Rem "r" under an Incremental Rem, with RemNote's two tags and their properties, the
 * plugin's list, its change listener and its review job. For what a dismissal keeps and gives back
 * (kept_properties.test.ts) and for a Rem with both tags (both_tags.test.ts).
 */
import { ns, pause, quiet, sessionStore } from './sdk_test_fakes';
import {
  allIncrementalRemKey, dismissedHistorySlotCode, dismissedPowerupCode, ieSettingsValuesKey, nextRepDateSlotCode,
  powerupCode, prioritySlotCode, repHistorySlotCode, rotationSlotCode,
} from './consts';
const { initIncrementalRem } = require('./incremental_rem') as typeof import('./incremental_rem');
const { runReviewJob } = require('./incremental_rem/review_jobs') as typeof import('./incremental_rem/review_jobs');
const { registerGlobalRemChangedListener } = require('../register/events') as typeof import('../register/events');
const { applyIncRemCacheChanges, loadIncrementalRemCache } = require('./incremental_rem/cache') as typeof import('./incremental_rem/cache');
quiet();
const later = global.setTimeout;
(global as any).setTimeout = (fn: () => void, ms = 0) => (ms < 30_000 ? later(fn, ms) : later(fn, ms).unref());

export const DAY = 86400000;
export const review = (daysAgo: number, over = {}) => ({ date: Date.now() - daysAgo * DAY, scheduled: Date.now() - daysAgo * DAY, ...over });
export const slot = (code: string, name: string) => `${code}/${name}`;
export type Values = Record<string, any>;

/** A Rem "r" under an Incremental Rem "parent" (priority 23, every 2 weeks). The default priority is 10. */
export function world(o: { priority?: string; rotation?: string; history?: any[] | null; dismissed?: any[]; refuse?: string[] } = {}) {
  const { session, storage } = sessionStore();
  session.set(allIncrementalRemKey, []);
  const inc = (priority?: string, rotation?: string, history: any[] | null = []): Values => ({
    ...(priority === undefined ? {} : { [slot(powerupCode, prioritySlotCode)]: [priority] }),
    ...(rotation === undefined ? {} : { [slot(powerupCode, rotationSlotCode)]: [rotation] }),
    [slot(powerupCode, nextRepDateSlotCode)]: [{ i: 'q', _id: 'day' }],
    ...(history ? { [slot(powerupCode, repHistorySlotCode)]: [JSON.stringify(history)] } : {}),
  });
  const rems: Record<string, { tags: Set<string>; values: Values; parent: string | null; text?: any[] }> = {
    parent: { tags: new Set([powerupCode]), parent: null, values: inc('23', 'every 2 weeks', [review(50)]) },
    r: o.dismissed
      ? { tags: new Set([dismissedPowerupCode]), parent: 'parent', values: { [slot(dismissedPowerupCode, dismissedHistorySlotCode)]: [JSON.stringify(o.dismissed)] } }
      : { tags: new Set([powerupCode]), parent: 'parent', values: inc(o.priority ?? '100', o.rotation ?? 'every 3 months', o.history === undefined ? [review(9, { interval: 9 })] : o.history) },
  };
  const rem = (id: string): any => {
    const at = rems[id];
    if (!at) return id === 'day' ? { _id: 'day', text: ['d'], hasPowerup: async () => false, getPowerupProperty: async () => '2027-01-01' } : undefined;
    const read = (c: string, s: string) => {
      if (o.refuse?.includes(s)) throw new Error('Plugin Error: refused');
      return at.values[slot(c, s)];
    };
    return {
      _id: id, parent: at.parent, text: at.text ?? [id], updatedAt: 1,
      hasPowerup: async (c: string) => at.tags.has(c),
      addPowerup: async (c: string) => void at.tags.add(c),
      // RemNote takes the properties away with the tag.
      removePowerup: async (c: string) => {
        at.tags.delete(c);
        for (const k of Object.keys(at.values)) if (k.startsWith(c + '/')) delete at.values[k];
      },
      getPowerupProperty: async (c: string, s: string) => { const v = read(c, s)?.[0]; return typeof v === 'string' ? v : ''; },
      getPowerupPropertyAsRichText: async (c: string, s: string) => read(c, s) ?? [],
      setPowerupProperty: async (c: string, s: string, v: any) => void (at.tags.add(c), (at.values[slot(c, s)] = v)),
      getSources: async () => [], getTagRems: async () => [], getChildrenRem: async () => [], getCards: async () => [],
      getParentRem: async () => (at.parent ? rem(at.parent) : undefined),
    };
  };
  let changed: any;
  const tagged = () => Object.keys(rems).filter((id) => rems[id].tags.has(powerupCode)).map(rem);
  const plugin: any = ns({
    rem: ns({ findOne: async (id: string) => rem(id), findMany: async (ids: string[]) => ids.map(rem).filter(Boolean) }),
    storage: ns({ ...storage, getSynced: async (k: string) => (k === ieSettingsValuesKey ? { 'default-priority': 10 } : undefined) }),
    richText: ns({ toString: async (t: any[]) => t.filter((x) => typeof x === 'string').join(''), rem: () => ({ value: async () => [{ i: 'q', _id: 'day' }] }) }),
    date: ns({ getDailyDoc: async () => rem('day') }),
    kb: ns({ getCurrentKnowledgeBaseData: async () => ({ _id: 'kb' }) }),
    powerup: ns({ getPowerupByCode: async () => ({ _id: 'tag', taggedRem: async () => tagged() }) }),
    event: ns({ addListener: (_n: string, _k: any, f: any) => void (changed = f) }),
    app: ns(), settings: ns(), window: ns(), queue: ns(), widget: ns(), track: () => undefined,
  });
  const text = (c: string, s: string) => rems.r.values[slot(c, s)]?.[0];
  return {
    plugin, session, rem: () => rem('r'), rems,
    /** As Opt+X in a document, or Dismiss Rem: the review job, with no review of its own. */
    dismiss: async (rep?: { reviewTimeSeconds: number }) => {
      const changes = new Map();
      await runReviewJob(plugin, { id: `j${Math.random()}`, kind: 'dismiss', remId: 'r', confirmedAt: Date.now(), rep } as any, changes);
      await applyIncRemCacheChanges(plugin, changes); // as the tracker does after its jobs
    },
    revive: async (options?: any) => (await initIncrementalRem(plugin, rem('r'), options), has()),
    mark: () => { const h = JSON.parse(text(dismissedPowerupCode, dismissedHistorySlotCode) ?? '[]'); return h[h.length - 1]; },
    listen: async () => { registerGlobalRemChangedListener(plugin); await loadIncrementalRemCache(plugin); },
    changed: (id = 'r') => changed({ remId: id }),
  };
  function has() { return [rems.r.values[slot(powerupCode, prioritySlotCode)]?.[0], rems.r.values[slot(powerupCode, rotationSlotCode)]?.[0]]; }
}
