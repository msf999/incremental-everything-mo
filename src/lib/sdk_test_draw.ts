/**
 * FORK-ONLY (2026-12-28), test-only: draws the plugin's widgets. The REAL SDK and the REAL widgets run in jsdom; every
 * call they make to RemNote comes to `host` below, takes time, and is answered from a small knowledge base
 * (sdk_test_draw_kb.ts). Import this first, and draw one widget a process: each has a frame of its own in RemNote.
 * `LOUD=1` lets the plugin's console lines through. (Begun by the reviews of 2026-12-25 and 2026-12-27.)
 */
for (const ext of ['.css']) require.extensions[ext] = () => {};
const { JSDOM } = require('jsdom');
export const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
  url: `https://plugin.test/index.html?widgetName=${process.env.WIDGET || 'queue'}&pluginId=x`,
  pretendToBeVisual: true,
});
const g: any = globalThis;
g.window = dom.window;
g.self = dom.window;
g.document = dom.window.document;
// UA="… RemNote/iPhone …" for the phone layout: lib/phone.ts and lib/mobile_experiments.ts say what they look at.
Object.defineProperty(g, 'navigator', { value: { userAgent: process.env.UA || 'Mozilla/5.0 (Macintosh) Chrome/143' }, configurable: true, writable: true });
Object.defineProperty(dom.window, 'navigator', { value: g.navigator, configurable: true });
for (const k of ['HTMLElement', 'Element', 'Node', 'Event', 'KeyboardEvent', 'MouseEvent', 'MutationObserver', 'getComputedStyle'])
  g[k] = (dom.window as any)[k];
class RO { observe() {} unobserve() {} disconnect() {} }
g.ResizeObserver = RO; (dom.window as any).ResizeObserver = RO;
(dom.window as any).matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
(dom.window as any).fetch = async () => ({ ok: false }); g.fetch = (dom.window as any).fetch;
dom.window.HTMLElement.prototype.scrollIntoView = function () {};
/** What window.open was asked for; it answers with a tab. Put `tabs.blocked = true` for a browser that blocks it. */
export const tabs = { opened: [] as string[], blocked: false };
(dom.window as any).open = (url: string) => (tabs.blocked ? null : (tabs.opened.push(url), { closed: false }));

export type Call = { at: number; method: string; args: any };
/** Every call to RemNote, in order. */
export const calls: Call[] = [];
export const session = new Map<string, any>();
export const synced = new Map<string, any>();
export const local = new Map<string, any>();
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Until the plugin has asked RemNote for nothing for a while: better than a fixed wait, which a busy machine outlasts. */
export async function settled(quietMs = 250, maxMs = 10_000) {
  const until = Date.now() + maxMs;
  while (Date.now() < until && Date.now() - (calls[calls.length - 1]?.at ?? 0) < quietMs) await sleep(20);
}
/** How long RemNote takes for each call (ms), and for single methods: net.slow['rem.setPowerupProperty'] = 400. */
export const net = { latency: 2, slow: {} as Record<string, number> };
/** What RemNote answers, by method. To have a call refused: `refuse`. */
export const handlers: Record<string, (args: any) => any> = {};
const refusals: { method: string; when: (args: any) => boolean }[] = [];
/** RemNote refuses this call from now on, where `when` says so, and answers the others as before. The answer puts it right again. */
export function refuse(method: string, when: (args: any) => boolean = () => true): () => void {
  const one = { method, when };
  refusals.push(one);
  return () => void refusals.splice(refusals.indexOf(one), 1);
}
let plugin: any;
export const thePlugin = () => plugin;
/** An event of RemNote's: fire('queue.load-card', undefined, {}); a listener with a key: fire('storage.session.changed', key). */
export const fire = (eventId: string, listenerKey: string | undefined, args?: any) =>
  plugin?._receive({ data: { isIntendedForRemNoteAPIPlugin: true, eventId, listenerKey, args } });

export async function host(method: string, args: any): Promise<any> {
  calls.push({ at: Date.now(), method, args });
  await sleep(net.slow[method] ?? net.latency);
  if (refusals.some((r) => r.method === method && r.when(args))) throw new Error('Plugin Error: refused');
  if (handlers[method]) return handlers[method](args);
  const copy = (v: any) => (v === undefined ? v : structuredClone(v));
  switch (method) {
    case 'storage.getSession': return copy(session.get(args.key));
    case 'storage.getSynced': return copy(synced.get(args.key));
    case 'storage.getLocal': return copy(local.get(args.key));
    case 'storage.setSession': session.set(args.key, copy(args.value)); void fire('storage.session.changed', args.key, args.value); return;
    case 'storage.setSynced': synced.set(args.key, copy(args.value)); void fire('storage.synced.changed', args.key, args.value); return;
    case 'storage.setLocal': local.set(args.key, copy(args.value)); void fire('storage.local.changed', args.key, args.value); return;
  }
  return undefined;
}
/** Loads widgets/<name>.tsx as RemNote would. One widget a process: each has a frame of its own in RemNote. */
export async function mount(widget: string) {
  const sdk = require('@remnote/plugin-sdk');
  sdk.RNPlugin.prototype._call = (t: string, r: any, n: any) => host(typeof n === 'string' ? n + '.' + t : Array.isArray(n) ? [...n, t].join('.') : t, r);
  require('../widgets/' + widget);
  plugin = (dom.window as any).__plugin;
  if (!plugin) throw new Error('no plugin');
  await plugin.receiveActivateMessage({ inSandbox: true, widgetInstanceId: 1, widgetOptions: { dimensions: { width: '100%', height: 'auto' } }, rootURL: 'https://plugin.test/', styleSheetHREFs: [] });
  return plugin;
}

/**
 * First thing in a `describe`: ends the process when its tests are over, which React and the plugin's trackers would keep
 * for ever, and with the right exit code, which node:test sets only when a process ends by itself.
 */
export function endsAfterwards() {
  const { after, afterEach } = require('node:test');
  let failed = false;
  afterEach((t: any) => void (failed ||= !!t?.error));
  after(() => void setTimeout(() => process.exit(failed ? 1 : 0), 500));
}

// ---- hands and eyes ----------------------------------------------------------------------------
const doc = () => dom.window.document;
export const text = () => (doc().body.textContent ?? '').replace(/\s+/g, ' ').trim();
/** The first button whose words or title match. */
export const button = (what: RegExp): HTMLButtonElement | undefined =>
  ([...doc().querySelectorAll('button')] as any[]).find((b) => what.test(`${b.textContent} ${b.title}`));
export async function click(el: Element | undefined | null) {
  if (!el) throw new Error('nothing to click');
  for (const t of ['mousedown', 'mouseup', 'click']) el.dispatchEvent(new (dom.window as any).MouseEvent(t, { bubbles: true, cancelable: true }));
  await sleep(30);
}
/** Types a whole value into a field, as React hears it. */
export async function type(el: HTMLInputElement | null, value: string) {
  if (!el) throw new Error('no field');
  Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(el, value);
  el.dispatchEvent(new (dom.window as any).Event('input', { bubbles: true }));
  await sleep(30);
}
export async function press(el: Element | null, key: string, more: any = {}) {
  if (!el) throw new Error('no field');
  el.dispatchEvent(new (dom.window as any).KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }));
  await sleep(30);
}
/** The plugin's own console lines are left out, unless LOUD=1. */
export const say = console.log;
if (!process.env.LOUD) for (const m of ['log', 'warn', 'error', 'info'] as const) console[m] = () => {};
