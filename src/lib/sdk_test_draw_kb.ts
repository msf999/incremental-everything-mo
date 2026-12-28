/**
 * FORK-ONLY (2026-12-28), test-only: a small knowledge base behind sdk_test_draw.ts. What is not answered here answers
 * undefined; add it to `handlers`.
 */
import { calls, handlers, session, sleep } from './sdk_test_draw';
import {
  allIncrementalRemKey, allIncrementalRemSlimKey, firstAddedSlotCode, nextRepDateSlotCode, powerupCode, prioritySlotCode,
  repHistorySlotCode, rotationSlotCode,
} from './consts';

export interface R {
  _id: string; text: any[]; parent?: string; isDoc?: boolean;
  powerups?: string[]; tags?: string[]; sources?: string[]; children?: string[];
  /** Property values, by `powerup/slot`; a value is rich text. */
  props?: Record<string, any[]>;
  cards?: number;
}
export const kb = new Map<string, R>();
export const add = (r: R) => {
  kb.set(r._id, r);
  if (r.parent) (kb.get(r.parent)!.children ??= []).push(r._id);
  return r;
};
/** 'day 2026-12-27': RemNote's page for a day, there when it is asked for. */
export const dayId = (d: Date | number) => {
  const x = new Date(d);
  return `day ${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};
const DAY = 86_400_000;
const at = (id?: string): R | undefined =>
  !id ? undefined : kb.get(id) ?? (id.startsWith('day ') ? add({ _id: id, text: [id], powerups: ['d'], isDoc: true }) : undefined);
const raw = (id?: string) => {
  const r = at(id);
  return r ? { _id: r._id, text: r.text, parent: r.parent ?? null, type: 1, children: r.children ?? [], updatedAt: 1 } : undefined;
};

/** An Incremental Rem: its next date in days from today, one review 9 days ago. Call fillCache() after the last one. */
export function incRem(id: string, o: { text?: any[]; priority?: number; dueIn?: number; rotation?: string; added?: number; history?: any[]; parent?: string } = {}) {
  const next = Date.now() + (o.dueIn ?? 0) * DAY;
  return add({
    _id: id, text: o.text ?? [id], parent: o.parent, powerups: [powerupCode],
    props: {
      [`${powerupCode}/${prioritySlotCode}`]: [String(o.priority ?? 20)],
      [`${powerupCode}/${nextRepDateSlotCode}`]: [{ i: 'q', _id: dayId(next) }],
      [`${powerupCode}/${rotationSlotCode}`]: [o.rotation ?? 'Default'],
      [`${powerupCode}/${firstAddedSlotCode}`]: [{ i: 'q', _id: dayId(Date.now() - (o.added ?? 30) * DAY) }],
      [`${powerupCode}/${repHistorySlotCode}`]: [JSON.stringify(o.history ?? [{ date: Date.now() - 9 * DAY, scheduled: Date.now() - 10 * DAY, interval: 9 }])],
    },
  });
}
export const prop = (id: string, slot: string, powerup = powerupCode) => kb.get(id)?.props?.[`${powerup}/${slot}`];
export const history = (id: string): any[] => JSON.parse(prop(id, repHistorySlotCode)?.[0] || '[]');
export const nextDay = (id: string): string | undefined => prop(id, nextRepDateSlotCode)?.[0]?._id?.slice(4);
/** The list of Incremental Rems as the hidden index frame keeps it in session storage. */
export async function fillCache() {
  const { getIncrementalRemFromRem } = require('./incremental_rem');
  const plugin: any = require('./sdk_test_draw').thePlugin();
  const list = [];
  for (const r of [...kb.values()]) if (r.powerups?.includes(powerupCode)) list.push(await getIncrementalRemFromRem(plugin, await plugin.rem.findOne(r._id)));
  await plugin.storage.setSession(allIncrementalRemKey, list);
  await plugin.storage.setSession(allIncrementalRemSlimKey, list.map(({ remId, nextRepDate, priority }: any) => ({ remId, nextRepDate, priority })));
  await plugin.storage.setSession('inc_rem_cache_fully_loaded', true);
}
export const cached = (id: string): any => (session.get(allIncrementalRemKey) ?? []).find((r: any) => r.remId === id);

/** What the queue hands a widget; for a popup put handlers['widget.getWidgetContext'] = () => ({ contextData: {…} }). */
export const ctx = { remId: 'A', widgetInstanceId: 7, queueCardData: { ieSlot: 's1' } } as any;
handlers['widget.getWidgetContext'] = () => ctx;
handlers['widget.getWidgetsAtLocation'] = () => [];
handlers['queue.inLookbackMode'] = () => false;
handlers['queue.getCurrentQueueScreenType'] = () => 15; // QueueItemType.Plugin: one of our items
handlers['window.getURL'] = () => 'https://www.remnote.com/w/kb1/flashcards';
handlers['rem.findOne'] = (a) => raw(a._id ?? a.remId ?? a.id);
handlers['rem.findMany'] = (a) => (a.ids ?? a.remIds ?? []).map(raw).filter(Boolean);
handlers['date.getDailyDoc'] = (a) => raw(dayId(new Date(a.date)));
handlers['kb.getCurrentKnowledgeBaseData'] = () => ({ _id: 'kb1', name: 'test' });
handlers['powerup.getPowerupByCode'] = (a) => ({ _id: `powerup ${a.powerupCode}`, text: [a.powerupCode], parent: null, type: 1, children: [] });
handlers['richText.toString'] = (a) => (a.richText ?? a.text ?? []).map((x: any) => (typeof x === 'string' ? x : x.text ?? '')).join('');
handlers['richText.normalize'] = (a) => a.richText ?? a.text;

const m: Record<string, (r: R, a: any) => any> = {
  hasPowerup: (r, a) => (r.powerups ?? []).includes(a.powerupCode ?? a.code),
  addPowerup: (r, a) => void ((r.powerups ??= []).includes(a.powerupCode) || r.powerups!.push(a.powerupCode)),
  // RemNote takes the values of a powerup away with its tag.
  removePowerup: (r, a) => {
    r.powerups = (r.powerups ?? []).filter((p) => p !== a.powerupCode);
    for (const k of Object.keys(r.props ?? {})) if (k.startsWith(a.powerupCode + '/')) delete r.props![k];
  },
  getPowerupProperty: (r, a) => {
    if (r._id.startsWith('day ')) return r._id.slice(4); // a day's Date
    const v = r.props?.[`${a.powerupCode}/${a.powerupSlot}`]?.[0];
    return typeof v === 'string' ? v : v?._id ?? '';
  },
  getPowerupPropertyAsRichText: (r, a) => r.props?.[`${a.powerupCode}/${a.powerupSlot}`] ?? [],
  // … and writing a property of a tag the Rem does not carry adds the tag.
  setPowerupProperty: (r, a) => {
    m.addPowerup(r, a);
    (r.props ??= {})[`${a.powerupCode}/${a.powerupSlot}`] = structuredClone(a.value);
  },
  taggedRem: (r) => [...kb.values()].filter((x) => x.powerups?.includes(r._id.replace(/^powerup /, ''))).map((x) => raw(x._id)),
  getTagRems: (r) => (r.tags ?? []).map(raw),
  getSources: (r) => (r.sources ?? []).map(raw),
  getParentRem: (r) => raw(r.parent),
  getChildrenRem: (r) => (r.children ?? []).map(raw),
  getDescendants: (r) => {
    const out: any[] = [];
    const walk = (id: string) => { for (const c of kb.get(id)?.children ?? []) { out.push(raw(c)); walk(c); } };
    walk(r._id);
    return out;
  },
  getCards: (r) => Array.from({ length: r.cards ?? 0 }, (_, i) => ({ _id: `${r._id}-c${i}`, remId: r._id })),
  isDocument: (r) => !!r.isDoc,
  isPowerupSlot: () => false, isProperty: () => false, getAliases: () => [],
};
for (const [name, fn] of Object.entries(m))
  handlers['rem.' + name] = (a) => {
    const id = a.remId ?? a._id;
    const r = at(id) ?? (String(id).startsWith('powerup ') ? { _id: id, text: [] } : undefined);
    if (!r) throw new Error('no rem ' + JSON.stringify(a));
    return fn(r, a);
  };
/** The calls that change something, in words. */
export const writes = (from = 0) =>
  calls.slice(from)
    .filter((c) => /^rem\.(set|add|remove)|^toast$|^window\.open|^queue\.(remove|goBack)|closePopup|openPopup/.test(c.method))
    .map((c) => `${c.method} ${Object.values(c.args ?? {}).map((v) => (typeof v === 'string' ? v : JSON.stringify(v))).join(' ')}`.slice(0, 110));

// ---- what RemNote draws over the frame (its document page, its outline) -------------------------------------------
// There on request, changed or removed only as the SDK asks, whatever has become of the component that asked.
export const overlays = new Map<string, { type: string; doc: string; cls: string }>();
export const answer = { createMs: 2 };
handlers['widgetEvents.createFakeEmbedComponent'] = async (a) => {
  const doc = a.externalProps.documentId ?? a.externalProps.remId;
  overlays.set(a.id, { type: a.type, doc, cls: a.externalProps.className ?? '' }); // drawn …
  await sleep(answer.createMs); // … and answered this much later
};
handlers['widgetEvents.updateFakeEmbedExternalProps'] = (a) => {
  const o = overlays.get(a.id);
  if (o) { o.doc = a.externalProps.documentId ?? a.externalProps.remId; o.cls = a.externalProps.className ?? ''; }
};
handlers['widgetEvents.unmountFakeEmbedComponent'] = (a) => void overlays.delete(a.id);
export const drawn = () => [...overlays.values()].map((o) => `${o.type}:${o.doc}`);
