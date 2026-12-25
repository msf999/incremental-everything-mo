/**
 * FORK-ONLY (2026-12-26), test-only: the parts of a stand-in for RemNote that several test files share. Import it
 * first, as sdk_test_env.ts. (From the review of 2026-12-25, whose tests are kept here.)
 */
import './sdk_test_env';
const sdk = require('@remnote/plugin-sdk');
const names: any = new Proxy({}, { get: (_t, k) => String(k) });
for (const k of [
  'AppEvents', 'SelectionType', 'WidgetLocation', 'RICH_TEXT_FORMATTING', 'SetRemType',
  'PropertyType', 'PropertyLocation', 'RemColor', 'RemType',
]) if (!sdk[k]) sdk[k] = names;
sdk.QueueItemType = { Plugin: 15 };
sdk.BuiltInPowerupCodes = { ...sdk.BuiltInPowerupCodes, DailyDocument: 'daily', UploadedFile: 'file' };
export const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Any namespace of the SDK: what is given, and calls that answer nothing for the rest. */
export const ns = (over: any = {}): any => new Proxy(over, { get: (t, k) => (k in t ? t[k] : async () => undefined) });
export function quiet() {
  for (const m of ['log', 'warn', 'error'] as const) console[m] = () => undefined;
}
/** Session storage whose trackers run on every write, the same value included (as RemNote broadcasts it). */
export function sessionStore() {
  const session = new Map<string, any>();
  const trackers: { keys: Set<string>; run: () => Promise<void> }[] = [];
  const storage = {
    getSession: async (k: string) => session.get(k),
    setSession: async (k: string, v: any) => {
      session.set(k, v);
      for (const t of trackers) if (t.keys.has(k)) void t.run();
    },
  };
  const track = (plugin: () => any) => (fn: any) => {
    const t = { keys: new Set<string>(), run: async () => undefined as void };
    const reading = ns({ ...storage, getSession: async (k: string) => (t.keys.add(k), session.get(k)) });
    t.run = async () => void (await fn(ns({ ...plugin(), storage: reading })));
    trackers.push(t);
    void t.run();
  };
  return { session, storage, track };
}
