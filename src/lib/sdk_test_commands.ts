/**
 * FORK-ONLY (2026-12-26), test-only: a small queue of Incremental Rems for the real bodies of the queue's commands
 * (register/commands.ts). Used by queue_commands.test.ts. (From the review of 2026-12-25.)
 */
import { ns, pause, quiet } from './sdk_test_fakes';
import {
  currentIncRemKey, nextRepDateSlotCode, pendingReviewJobQueueKey, powerupCode, prioritySlotCode, repHistorySlotCode,
  SECOND_PRESS_FLOAT, secondPressKey,
} from './consts';

const DAY = 86400000;
const dayId = (d: Date) => `day ${new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)}`;

export interface World {
  plugin: any;
  /** How long RemNote takes for the next item's widget; and for one write. */
  mountMs: number;
  writeMs: number;
  onScreen: () => string | undefined;
  left: string[];
  popups: { id: string; remId: string }[];
  toasts: string[];
  /** What the card for a second Opt+X says, while it is up. */
  card: () => string | undefined;
  /** What was handed to the background: `dismiss A`. */
  jobs: () => string[];
  reviews: (id: string) => number;
  press: (commandId: string) => Promise<void>;
  /** What a widget writes into session storage. */
  setSession: (key: string, value: unknown) => Promise<void>;
  /** The queue moves on, whatever moved it (a button of the row, RemNote's own key). */
  moveOn: () => void;
}

/** The plugin's modules are shared by all queues of a test file: what an older one still does must not reach them. */
let newest = 0;

export async function makeQueue(ids: string[]): Promise<World> {
  const mine = ++newest;
  quiet();
  const slots = new Map<string, Record<string, any>>();
  for (const id of ids)
    slots.set(id, {
      [nextRepDateSlotCode]: [{ i: 'q', _id: dayId(new Date()) }],
      [prioritySlotCode]: ['20'],
      [repHistorySlotCode]: [JSON.stringify([{ date: Date.now() - 9 * DAY, scheduled: Date.now() - 10 * DAY, interval: 9 }])],
    });
  const session = new Map<string, unknown>();
  const listeners: Record<string, ((d: any) => void)[]> = {};
  const trackers: { keys: Set<string>; run: () => Promise<void> }[] = [];
  const commands = new Map<string, () => Promise<void>>();
  const floats = new Map<string, string>();
  let at = 0;

  const storage = {
    getSession: async (k: string) => session.get(k),
    setSession: async (k: string, v: unknown) => {
      session.set(k, v);
      if (mine === newest) for (const t of trackers) if (t.keys.has(k)) void t.run();
    },
    getSynced: async () => undefined, setSynced: async () => undefined, getLocal: async () => undefined, setLocal: async () => undefined,
  };
  const rem = (id: string): any =>
    id?.startsWith('day ')
      ? { _id: id, text: [id], hasPowerup: async () => false, getPowerupProperty: async () => id.slice(4) }
      : slots.has(id)
      ? {
          _id: id, parent: null, text: [id],
          hasPowerup: async (c: string) => c === powerupCode,
          getSources: async () => [], getTagRems: async () => [], getChildrenRem: async () => [], getCards: async () => [],
          getPowerupPropertyAsRichText: async (_c: string, s: string) => slots.get(id)![s] ?? [],
          getPowerupProperty: async (_c: string, s: string) => slots.get(id)![s]?.[0] ?? '',
          setPowerupProperty: async (_c: string, s: string, v: any[]) => (await pause(w.writeMs), void (slots.get(id)![s] = v)),
        }
      : undefined;
  const plugin: any = ns({
    rem: ns({ findOne: async (id: string) => rem(id), findMany: async (l: string[]) => l.map(rem).filter(Boolean) }),
    richText: ns({ toString: async (t: any[]) => (t ?? []).filter((x) => typeof x === 'string').join(''), rem: (r: any) => ({ value: async () => [{ i: 'q', _id: r._id }] }) }),
    date: ns({ getDailyDoc: async (d: Date) => rem(dayId(d)) }),
    kb: ns({ getCurrentKnowledgeBaseData: async () => ({ _id: 'kb' }) }),
    window: ns({
      getURL: async () => '/flashcards',
      openFloatingWidget: async (name: string) => (floats.set(`${name} ${floats.size}`, name), `${name} ${floats.size - 1}`),
      isFloatingWidgetOpen: async (id: string) => floats.has(id),
      closeFloatingWidget: async (id: string) => void floats.delete(id),
    }),
    queue: ns({
      getCurrentQueueScreenType: async () => (ids[at] ? 15 : undefined),
      inLookbackMode: async () => false,
      removeCurrentCardFromQueue: async () => w.moveOn(),
    }),
    event: ns({ addListener: (n: string, _k: any, cb: any) => void (listeners[n] ??= []).push(cb), removeListener: () => undefined }),
    storage: ns(storage),
    widget: ns({ openPopup: async (id: string, c: any) => void w.popups.push({ id, remId: c?.remId }) }),
    app: ns({ toast: async (m: string) => void w.toasts.push(m), registerCommand: async (c: any) => void commands.set(c.id, c.action) }),
    settings: ns({}), editor: ns({}), focus: ns({}), powerup: ns({}), card: ns({}),
    track: (fn: any) => {
      const t = { keys: new Set<string>(), run: async () => undefined as void };
      t.run = async () => void (await fn({ ...plugin, storage: { ...storage, getSession: async (k: string) => (t.keys.add(k), session.get(k)) } }));
      trackers.push(t);
      void t.run();
    },
    manifest: { id: 'x' }, rootURL: '',
  });
  const mount = async (index: number) => {
    await pause(w.mountMs);
    if (at !== index || !ids[at]) return;
    await storage.setSession(currentIncRemKey, undefined); // queue.tsx: the first render knows no Rem yet
    await storage.setSession(currentIncRemKey, ids[at]);
  };
  const w: World = {
    plugin, mountMs: 0, writeMs: 0, left: [], popups: [], toasts: [],
    onScreen: () => ids[at],
    card: () => ([...floats.values()].includes(SECOND_PRESS_FLOAT) ? (session.get(secondPressKey) as any)?.message : undefined),
    jobs: () => ((session.get(pendingReviewJobQueueKey) as any[]) ?? []).map((job) => `${job.kind} ${job.remId}`),
    reviews: (id) => JSON.parse(slots.get(id)![repHistorySlotCode][0]).length - 1,
    press: async (id) => commands.get(id)!(),
    setSession: storage.setSession,
    moveOn: () => {
      if (ids[at]) w.left.push(ids[at]);
      at++;
      for (const cb of listeners.QueueLoadCard ?? []) cb({});
      void mount(at);
    },
  };
  require('./queue_item_on_screen').registerQueueItemTracking(plugin);
  require('./queue_turn').registerQueueTurnTracking(plugin);
  await require('../register/commands').registerCommands(plugin);
  await pause(5);
  for (const cb of listeners.QueueLoadCard ?? []) cb({});
  await mount(0);
  await pause(20);
  return w;
}
