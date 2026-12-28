/**
 * FORK-ONLY (2026-12-26), test-only: a stand-in for RemNote and its queue on a clock of its own, so that the real
 * register/events.ts, register/callbacks.ts and lib/queue_prefetch.ts run together: every call to RemNote takes time,
 * and answers and events arrive in the order RemNote sent them. Used by queue_entry.test.ts. Import it first. (From
 * the review of 2026-12-25.) `LOUD=1` lets the plugin's console lines through; `world.log` holds what happened.
 * `world.refuse = (call) => boolean` has RemNote refuse a call: 'get <key>', 'set <key>', 'allRemInFolderQueue' (2026-12-28).
 */
import './sdk_test_env';

// ---- a clock of its own -------------------------------------------------------------------------
const realImmediate = setImmediate;
type Timer = { at: number; seq: number; fn: () => void; id: number };
let now = 1_800_000_000_000;
let seq = 0;
let timers: Timer[] = [];
(globalThis as any).setTimeout = (fn: (...a: any[]) => void, ms = 0, ...a: any[]) => {
  const t = { at: now + Math.max(0, ms || 0), seq: ++seq, fn: () => fn(...a), id: ++seq };
  timers.push(t);
  return t.id as any;
};
(globalThis as any).clearTimeout = (id: any) => {
  timers = timers.filter((t) => t.id !== id);
};
(globalThis as any).setInterval = () => 0;
Date.now = () => now;
const settle = () => new Promise<void>((r) => realImmediate(() => r()));
export const clock = () => now;
/** Lets `ms` pass. */
export async function pass(ms: number) {
  const until = now + ms;
  for (;;) {
    await settle();
    timers.sort((a, b) => a.at - b.at || a.seq - b.seq);
    const next = timers[0];
    if (!next || next.at > until) break;
    timers.shift();
    now = Math.max(now, next.at);
    next.fn();
  }
  now = until;
}
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const sdk = require('@remnote/plugin-sdk');
sdk.AppEvents = {
  QueueEnter: 'queue.enter', QueueExit: 'queue.exit', URLChange: 'url', QueueLoadCard: 'queue.load-card',
  QueueCompleteCard: 'queue.complete-card', GlobalRemChanged: 'global.rem',
};
sdk.QueueItemType = { Plugin: 15, ForwardCard: 1 };
sdk.SpecialPluginCallback = { GetNextCard: 'GetNextCard' };
sdk.WidgetLocation = {};

if (!process.env.LOUD) for (const k of ['log', 'warn'] as const) console[k] = () => {};

const { resetLightModeForTests } = require('./mobileUtils');
const { resetSuperLightModeForTests } = require('./super_light');
const C = require('./consts');
let events = require('../register/events');
let callbacks = require('../register/callbacks');
let prefetch = require('./queue_prefetch');
let swap = require('./queue_swap');
/** The plugin's modules anew, as after a restart. */
function freshModules() {
  for (const k of Object.keys(require.cache)) if (/\/src\/(lib|register|components)\//.test(k) && !/sdk_test/.test(k)) delete require.cache[k];
  require('./mobileUtils').resetLightModeForTests(true);
  require('./super_light').resetSuperLightModeForTests({ active: false, reason: 'setting-off', os: 'macos', phone: false });
  events = require('../register/events'); callbacks = require('../register/callbacks'); prefetch = require('./queue_prefetch'); swap = require('./queue_swap');
}

export const DAY = 86_400_000;
export type Item = { id: string; priority: number; next: number; tagged: boolean };

export function makeWorld(opts: { lag?: number; items: Item[]; docs: Record<string, { ids: string[]; scopeMs?: number }>; cardsPerRem?: any; inclusive?: boolean; noSlot?: boolean }) {
  resetLightModeForTests(true);
  resetSuperLightModeForTests({ active: false, reason: 'setting-off', os: 'macos', phone: false });
  const lag = opts.lag ?? 4;
  const session = new Map<string, any>();
  const synced = new Map<string, any>([['cardsPerRem_kb', opts.cardsPerRem ?? 6]]);
  const local = new Map<string, any>();
  const items = new Map(opts.items.map((i) => [i.id, i]));
  const listeners = new Map<string, ((d: any) => void)[]>();
  const css = new Map<string, string>();
  const log: string[] = [];
  const world: any = { url: '/w/kb/start', session, synced, local, items, css, log, listeners };
  const t0 = now;
  const note = (s: string) => log.push(`${String(now - t0).padStart(6)} ${s}`);
  const clone = (v: any) => (v === undefined ? v : structuredClone(v));

  // A call: there in lag/2, answered from what is true then, back in lag/2.
  let frame = 0; // the index frame; a call made by one that has gone since never answers
  const call = <T>(fn: () => T, cost = 0): Promise<T> => {
    const mine = frame;
    return new Promise((res) => setTimeout(() => { if (mine !== frame) return; const v = fn(); setTimeout(() => { if (mine === frame) res(v); }, cost + lag / 2); }, lag / 2));
  };
  const emit = (name: string, data?: any) => setTimeout(() => { for (const l of [...(listeners.get(name) ?? [])]) Promise.resolve(l(data) as any).catch((e: any) => note('A LISTENER HAS THROWN: ' + e?.message)); }, lag / 2);

  const rem = (id: string): any => {
    const doc = opts.docs[id];
    const it = items.get(id);
    if (!doc && !it) return undefined;
    const lines = () => (doc ? doc.ids.map((x) => ({ _id: x, ...bare })) : []);
    return {
      _id: id, text: [id], updatedAt: 1,
      hasPowerup: () => call(() => !!items.get(id)?.tagged),
      getTagRems: () => call(() => []),
      getCards: () => call(() => []),
      getChildrenRem: () => call(() => []),
      getDescendants: () => call(lines, doc?.scopeMs ?? 0),
      allRemInDocumentOrPortal: () => call(() => []),
      allRemInFolderQueue: () => refused('allRemInFolderQueue') ?? call(() => []),
      getSources: () => call(() => []), taggedRem: () => call(() => []),
      remsBeingReferenced: () => call(() => []), remsReferencingThis: () => call(() => []),
      getPowerupPropertyAsRichText: (_c: string, s: string) => call(() => (s === C.prioritySlotCode ? [String(items.get(id)!.priority)] : [])),
      getPowerupProperty: () => call(() => JSON.stringify([{ date: 1, scheduled: 1, nextRepMs: items.get(id)!.next }])),
    };
  };
  const none = async () => [];
  const bare = { getSources: none, taggedRem: none, remsBeingReferenced: none, remsReferencingThis: none };

  const refused = (what: string) =>
    world.refuse?.(what) ? new Promise<any>((_answer, refuse) => setTimeout(() => refuse(new Error('Plugin Error: refused')), lag)) : undefined;
  const getSession = (k: string) => refused('get ' + k) ?? call(() => clone(session.get(k)));
  const plugin: any = {
    id: 'mo', manifest: { id: 'mo' },
    kb: { getCurrentKnowledgeBaseData: () => call(() => ({ _id: 'kb' })) },
    window: { getURL: () => call(() => world.url) },
    focus: { getFocusedRem: () => call(() => undefined) },
    rem: { findOne: (id: string) => call(() => rem(id)), findByName: () => call(() => undefined) },
    richText: { toString: (r: any) => call(() => (r || []).join('')) },
    powerup: {
      getPowerupByCode: () => call(() => ({ taggedRem: () => call(() => [...items.values()].filter((i) => i.tagged).map((i) => rem(i.id))) })),
      getPowerupSlotByCode: () => call(() => ({ _id: 'slot' })),
    },
    storage: {
      getSession, setSession: (k: string, v: any) => refused('set ' + k) ?? call(() => { session.set(k, clone(v)); emit('storage:' + k); }),
      getSynced: (k: string) => call(() => clone(synced.get(k))), setSynced: (k: string, v: any) => call(() => void synced.set(k, clone(v))),
      getLocal: (k: string) => call(() => clone(local.get(k))), setLocal: (k: string, v: any) => call(() => void local.set(k, clone(v))),
    },
    app: {
      registerCSS: (id: string, text: string) => { setTimeout(() => css.set(id, text), lag / 2); return Promise.resolve(); },
      unregisterMenuItem: async () => {}, toast: async (m: string) => note('toast ' + m),
      registerCallback: (_n: string, fn: any) => { world.getNextCard = fn; },
    },
    event: {
      addListener: (n: string, _k: any, fn: any) => { if (!listeners.has(n)) listeners.set(n, []); listeners.get(n)!.push(fn); },
      removeListener: (n: string, _k: any, fn: any) => listeners.set(n, (listeners.get(n) ?? []).filter((x) => x !== fn)),
    },
    // As in the SDK: one run at a time, and once more when a key it read changed meanwhile. What a run depends on is
    // noted when the call is answered, the rest is let go of after the run, and a body that throws never runs again.
    track: (fn: (rp: any) => Promise<any>) => {
      let busy = false, again = false;
      let keys = new Set<string>();
      const run = async (): Promise<void> => {
        if (busy) { again = true; return; }
        busy = true;
        const asked = new Set<string>();
        const reactive = { ...plugin, storage: { ...plugin.storage, getSession: async (k: string) => {
          const value = await getSession(k);
          asked.add(k);
          if (!keys.has(k)) { keys.add(k); plugin.event.addListener('storage:' + k, undefined, run); }
          return value;
        } } };
        try { await fn(reactive); } catch (e: any) { note('A TRACKER HAS THROWN: ' + e?.message); return; }
        for (const k of [...keys]) if (!asked.has(k)) { keys.delete(k); plugin.event.removeListener('storage:' + k, undefined, run); }
        busy = false;
        if (again) { again = false; void run(); }
      };
      void run();
    },
    queue: {
      getCurrentQueueScreenType: () => refused('screenType') ?? call(() => world.screen?.type),
      getNumRemainingCards: () => call(() => left()),
      inLookbackMode: () => call(() => false),
      removeCurrentCardFromQueue: () => call(() => pop()),
    },
  };

  // ---- RemNote's queue: one slot ahead, no plugin asked for the very first pop -------------------
  world.shown = [] as string[];
  let widget = 0;
  const ask = async () => {
    const mine = world.visit;
    const info = { mode: world.mode, subQueueId: world.sub, cardsPracticed: world.practiced, numCardsRemaining: left() };
    const a = await new Promise<any>((r) => setTimeout(async () => r(await world.getNextCard(info)), lag / 2));
    if (mine === world.visit) world.pending = a;
    note(`GetNextCard -> ${a ? a.remId : 'null'} (cards left ${info.numCardsRemaining})`);
  };
  /** Cards left: with or without the one on the screen (which of the two RemNote counts is not known). */
  const left = () => world.cards + (opts.inclusive && world.screen?.type === 1 ? 1 : 0);
  const show = (x: any) => {
    world.screen = x;
    const me = ++widget;
    if (!x) { note('SCREEN finished'); return; }
    emit('queue.load-card', x.type === 1 ? { cardId: 'c' } : {});
    if (x.type === 1) { note('SCREEN flashcard'); return; }
    // The queue widget: names its slot and the Rem it shows, and follows Another.
    const ctx = { remId: x.remId, queueCardData: opts.noSlot ? undefined : x };
    void (async () => {
      await wait(150);
      let last: string | undefined;
      while (me === widget) {
        await wait(lag);
        const s = session.get(C.queueSlotSwapKey);
        const id = swap.remInSlot(ctx, s ?? null);
        if (me !== widget) return;
        if (id !== last) {
          last = id; world.onScreen = id; world.shown.push(id); note('SCREEN item ' + id);
          void plugin.storage.setSession(C.queueSlotOnScreenKey, { slot: swap.slotOf(ctx), remId: id });
          void plugin.storage.setSession(C.currentIncRemKey, id);
        }
        await wait(20);
      }
    })();
  };
  const pop = () => {
    world.onScreen = undefined;
    world.practiced++;
    if (world.pending) { const p = world.pending; world.pending = null; show(p); }
    else if (world.cards > 0) { world.cards--; show({ type: 1 }); }
    else show(undefined);
    void ask();
  };
  world.pop = pop;
  /** Opens a queue as RemNote does. `enter`: how many QueueEnter events come (2 as a rule). */
  world.open = (url: string, sub: string | undefined, o: { mode?: string; cards?: number; enter?: number; urlEvent?: number; enterAt?: number; askAt?: number } = {}) => {
    world.url = url; world.visit = (world.visit ?? 0) + 1;
    Object.assign(world, { sub, mode: o.mode ?? 'normal', cards: o.cards ?? 50, practiced: 0, pending: null, onScreen: undefined });
    note(`OPEN ${url}`);
    setTimeout(() => emit('url'), o.urlEvent ?? 0);
    for (let i = 0; i < (o.enter ?? 2); i++) setTimeout(() => emit('queue.enter', { subQueueId: sub }), (o.enterAt ?? 10) + i);
    setTimeout(() => {
      if (world.cards > 0) { world.cards--; show({ type: 1 }); } else show(undefined);
      void ask();
    }, o.askAt ?? 20);
  };
  world.leave = (exitEvent = false) => {
    world.url = '/w/kb/page'; world.visit++; world.pending = null; world.onScreen = undefined; world.screen = undefined; widget++;
    note('LEAVE');
    if (exitEvent) emit('queue.exit', {});
    emit('url');
  };
  world.review = (id: string) => { items.get(id)!.next = now + DAY; };
  /** The counter as the top bar shows it. */
  world.counter = () => /content: '\s*\+ ([^']*)'/.exec(css.get(C.queueCounterId) ?? '')?.[1];
  world.sessionKeys = C;
  world.setCache = () => {
    const list = [...items.values()].filter((i) => i.tagged).map((i) => ({ remId: i.id, nextRepDate: i.next, priority: i.priority, history: [{ date: 1, scheduled: 1, nextRepMs: i.next }] }));
    session.set(C.allIncrementalRemKey, list);
    session.set(C.allIncrementalRemSlimKey, list.map(({ remId, nextRepDate, priority }) => ({ remId, nextRepDate, priority })));
    session.set('inc_rem_cache_fully_loaded', true);
  };
  world.setCache();
  world.plugin = plugin;
  world.note = note;
  world.emit = emit;
  Object.defineProperty(world, 'prefetch', { get: () => prefetch });
  Object.defineProperty(world, 'mods', { get: () => ({ events, callbacks, prefetch, swap, cache: require('./incremental_rem/cache') }) });
  /** The index frame goes and comes back; RemNote's queue, what it holds and session storage stay. */
  world.restart = () => { note('PLUGIN RESTART'); frame++; listeners.clear(); freshModules(); world.start(); };
  /** The index frame's part of the plugin, as index.tsx starts it. */
  world.start = () => {
    require('./queue_item_on_screen').registerQueueItemTracking(plugin);
    events.registerQueueExitListener(plugin, callbacks.resetSessionItemCounter);
    events.registerQueueEnterListener(plugin, callbacks.resetSessionItemCounter);
    events.registerURLChangeListener(plugin, callbacks.resetSessionItemCounter);
    callbacks.registerCallbacks(plugin);
    prefetch.registerPrefetchTrackers(plugin);
  };
  return world;
}
export const due = (id: string, priority = 50): Item => ({ id, priority, next: 1_700_000_000_000, tagged: true });
