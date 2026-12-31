import { PluginRem, ReactRNPlugin, RNPlugin } from '@remnote/plugin-sdk';
import { allIncrementalRemKey, allIncrementalRemSlimKey, powerupCode } from '../consts';
import { IncrementalRem } from './types';
import { getIncrementalRemFromRem } from './index';
import { FORK_FEATURES } from '../fork_gates'; // FORK (Deviation 13, 10297b3 sync): warmStartCache
import {
  INCREM_MAX_WARM_STORE_AGE_MS,
  loadPersistedIncRems,
  persistIncRemStore,
  snapshotIncRemDirtySet,
  takeMarkedSinceCatchUp, // FORK (2026-12-23, R-061)
  markAgainForCatchUp, // FORK (2026-12-26)
} from './persistence';
import { keepHistoryOfUntagged } from '../dismissed'; // FORK (2026-12-26)
import { isSuperLightMode } from '../super_light';
import { isOperationSuppressed } from '../operation_suppression'; // FORK (2026-12-23, R-061)
import { untilAnswered } from '../track'; // FORK (2026-12-30)

/**
 * The only fields queue item selection actually uses. See
 * {@link allIncrementalRemSlimKey} for why this projection exists.
 *
 * `IncrementalRem` is structurally assignable to this, so consumers can fall
 * back to the full cache without mapping.
 */
export type SlimIncRem = {
  remId: string;
  nextRepDate: number;
  priority: number;
};

const toSlim = (r: IncrementalRem): SlimIncRem => ({
  remId: r.remId,
  nextRepDate: r.nextRepDate,
  priority: r.priority,
});

/**
 * THE writer for the IncRem session cache. Use this instead of calling
 * `setSession(allIncrementalRemKey, …)` directly.
 *
 * It exists so the full cache and its slim projection cannot drift. Queue item
 * selection reads only the slim key, so any writer that updates membership,
 * `priority` or `nextRepDate` without updating both would silently feed the
 * queue stale data — new IncRems would never be offered, and changed priorities
 * would not reorder.
 *
 * The one deliberate exception is `history_notes.ts`, which patches only the
 * `history` field of an entry already present. None of the three slim fields can
 * change there, so its inlined write (kept inline to avoid an import cycle)
 * stays correct.
 *
 * SUPER LIGHT MODE (lib/super_light.ts) keeps no IncRem cache. Every writer in this
 * file returns before reading or writing it, so a caller that has just written a Rem
 * (a review job, a priority save) simply skips the cache step: the Rem's own slots
 * are the only copy, and readers there go to the Rem.
 */
export async function writeIncRemCaches(
  plugin: RNPlugin,
  allRems: IncrementalRem[]
): Promise<void> {
  if (await isSuperLightMode(plugin)) return;
  // FORK (2026-12-30): each asked for again when it is refused. With the short one alone refused, the queue went by the old
  // one, and the pass that puts such things right compares the full one: it saw nothing to do until the next write.
  await Promise.all([
    untilAnswered('the list', () => plugin.storage.setSession(allIncrementalRemKey, allRems), { tries: 3 }),
    untilAnswered('the short list', () => plugin.storage.setSession(allIncrementalRemSlimKey, allRems.map(toSlim)), { tries: 3 }),
  ]);
}

/**
 * Ids of every Rem known to carry the Incremental powerup, as of the last full
 * cache load in THIS realm.
 *
 * Used only as a fast-path filter, never as a source of truth: a hit means "go
 * read the real data", a miss means "this Rem has never been incremental, don't
 * bother". It exists so the GlobalRemChanged listener — which fires for every
 * Rem edit in the knowledge base, thousands of times a session — stops pulling
 * the entire 7.99MB cache across the bridge just to discover that the changed
 * Rem was never incremental in the first place.
 *
 * Staleness is safe in the direction that matters. A Rem made incremental since
 * the last load is missing from the set, so its cache lookup is skipped — but
 * the caller's existing fallback reads the Rem's own slots directly, which is
 * where that history lives anyway. A Rem removed since the last load lingers in
 * the set, costing one unnecessary lookup.
 *
 * Only populated in the realm that runs `loadIncrementalRemCache` (the index
 * widget, via the tracker). Elsewhere it stays empty, and `isKnownIncRemId`
 * reports "unknown" so callers keep their old behaviour.
 */
const knownIncRemIds = new Set<string>();
let knownIncRemIdsPopulated = false;

/**
 * Three-state on purpose: `true` = known incremental, `false` = known NOT
 * incremental, `undefined` = no index in this realm, decide some other way.
 */
export function isKnownIncRemId(remId: string): boolean | undefined {
  if (!knownIncRemIdsPopulated) return undefined;
  return knownIncRemIds.has(remId);
}

/**
 * Updates the incremental rem cache in session storage.
 *
 * MERGES onto the existing entry rather than replacing it, and refuses to write
 * a result that is not a valid `IncrementalRem`.
 *
 * FORK (2026-08-13, issues #3/#8 of the bug hunt) — why both guards exist:
 * this used to be `allRems.filter(...).concat(updatedIncRem)`, a straight
 * replace, with the parameter typed as a complete `IncrementalRem`. One caller
 * (`priority_light.tsx`) cast a `{remId, priority}` literal through `as any` and
 * so replaced a full entry with a two-field object. The cached rem lost
 * `nextRepDate`, and the queue selector's `Date.now() >= x.nextRepDate`
 * (register/callbacks.ts) is a NaN comparison against `undefined` — always
 * false — so the rem silently vanished from the queue and the due counter for
 * the rest of the session, with no error anywhere. `rotation` and `history`
 * went with it.
 *
 * Merging makes a partial update express what it means, so callers may now pass
 * just the fields they changed. The `safeParse` gate is the backstop: if the
 * merged result is still incomplete — a partial update for a rem that is not in
 * the cache yet — the write is skipped rather than poisoning the cache with an
 * entry the queue can never match. Callers passing a complete object (21 of the
 * 22 sites) are unaffected: merge is a no-op for them.
 *
 * @param plugin Plugin instance
 * @param updatedIncRem The rem's changed fields; must carry `remId`
 */
/**
 * Serialises every cache mutation.
 *
 * FORK (2026-08-14, bug-hunt #44). `updateIncrementalRemCache` and
 * `removeIncrementalRemCache` are both read-modify-write over ONE session key,
 * and they are called concurrently from the tracker, the answer buttons, the
 * priority popups, the editor timers and GetNextCard. Interleaved calls lost
 * updates: two rems changed at once, and whichever read first overwrote the
 * other's write — silently, since neither call fails. Chaining them costs a
 * microtask and makes the sequence deterministic.
 *
 * ⚠️ SCOPE, corrected 2026-08-15 (review §2.11) — the original wording above
 * over-claimed. `cacheWriteChain` is MODULE-scoped, and every widget is its own
 * webpack entry running in its own iframe, so each JS context has its own chain.
 * The callers listed above therefore do NOT share this lock: it serialises writes
 * WITHIN one context only. The #44 verification exercised a single context and so
 * could not have caught this. `action_guard.ts` states the same limit honestly
 * ("one flag per JS context") and this is the same class of constraint.
 *
 * There is no cheap correct fix — session storage offers no compare-and-swap — and
 * the merge + safeParse gate below still bounds the damage: a lost update costs one
 * stale field until the next read, not a destroyed entry. `loadIncrementalRemCache`
 * also builds its whole array BEFORE taking the lock, so even in-context the final
 * swap prevents interleaving but not clobbering.
 */
let cacheWriteChain: Promise<unknown> = Promise.resolve();
function withCacheLock<T>(fn: () => Promise<T>): Promise<T> {
  const result = cacheWriteChain.then(fn, fn);
  // Swallow rejections on the CHAIN only (callers still see their own), so one
  // failed write cannot poison every later one.
  cacheWriteChain = result.then(
    () => undefined,
    () => undefined
  );
  return result;
}

export async function updateIncrementalRemCache(
  plugin: RNPlugin,
  updatedIncRem: Partial<IncrementalRem> & { remId: string }
): Promise<void> {
  if (await isSuperLightMode(plugin)) return;
  return withCacheLock(async () => {
    const allRems: IncrementalRem[] =
    (await plugin.storage.getSession(allIncrementalRemKey)) || [];

  const existing = allRems.find((r) => r.remId === updatedIncRem.remId);
  const merged = existing ? { ...existing, ...updatedIncRem } : updatedIncRem;

  const parsed = IncrementalRem.safeParse(merged);
  if (!parsed.success) {
    // Not a usable cache entry — most likely a partial update for a rem the
    // cache has not loaded yet. Dropping it is correct: the tracker's next read
    // inserts the real thing, whereas writing this would hide the rem instead.
    console.warn(
      '[IncRemCache] skipped update — merged entry is not a valid IncrementalRem',
      updatedIncRem.remId,
      parsed.error.issues.map((i) => i.path.join('.'))
    );
    return;
  }

  const updatedAllRems = allRems
    .filter((r) => r.remId !== updatedIncRem.remId)
    .concat(parsed.data);
  // FORK: `parsed.data` (the safeParse'd merge), never the raw partial — that is
  // the #3/#8 guard. The WRITE goes through upstream's writeIncRemCaches so the
  // slim projection cannot drift from the full cache: queue item selection reads
  // only the slim key, so a writer that skipped it would silently feed the queue
  // stale priorities and due dates.
  await writeIncRemCaches(plugin, updatedAllRems);
  if (knownIncRemIdsPopulated) knownIncRemIds.add(updatedIncRem.remId);
  });
}

type IncRemCacheChangeMap = Map<string, IncrementalRem | null>; // FORK (2026-12-23)

/**
 * Applies several cache changes with one read and one write — an IncRem to
 * upsert, or `null` to remove it. For a caller that changes many rems at once
 * (the tracker's review jobs), where one updateIncrementalRemCache per rem
 * would move the whole cache across the bridge every time.
 */
export async function applyIncRemCacheChanges(
  plugin: RNPlugin,
  // FORK (2026-12-23, R-061): or a function that decides them from the list as it is INSIDE the lock.
  decide: IncRemCacheChangeMap | ((current: IncrementalRem[]) => IncRemCacheChangeMap)
): Promise<void> {
  if (typeof decide !== 'function' && decide.size === 0) return;
  if (await isSuperLightMode(plugin)) return;
  // FORK (10297b3 sync): the same two guards the fork's single-entry writers have.
  // (#44) It shares the write chain — this is one more read-modify-write of the same key,
  // and outside the chain it could overwrite an update made between its read and its write.
  // (#3/#8) An upsert REPLACES the cached entry, so one that is not a complete, valid
  // IncrementalRem is dropped rather than written: an entry without nextRepDate makes the
  // Rem vanish from the queue for the rest of the session.
  return withCacheLock(async () => {
    const allRems: IncrementalRem[] =
      (await plugin.storage.getSession(allIncrementalRemKey)) || [];
    const changes = typeof decide === 'function' ? decide(allRems) : decide;
    if (changes.size === 0) return;
    const upserts: IncrementalRem[] = [];
    const skipped = new Set<string>();
    for (const [remId, entry] of changes) {
      if (entry === null) continue;
      const parsed = IncrementalRem.safeParse(entry);
      if (parsed.success) {
        upserts.push(parsed.data);
      } else {
        skipped.add(remId);
        console.warn(
          '[IncRemCache] skipped batch upsert — not a valid IncrementalRem',
          remId,
          parsed.error.issues.map((i) => i.path.join('.'))
        );
      }
    }
    await writeIncRemCaches(
      plugin,
      // A skipped entry keeps whatever the cache already holds for that Rem.
      allRems.filter((r) => !changes.has(r.remId) || skipped.has(r.remId)).concat(upserts)
    );
    if (knownIncRemIdsPopulated) {
      for (const [remId, entry] of changes) {
        if (entry) knownIncRemIds.add(remId);
        else knownIncRemIds.delete(remId);
      }
    }
  });
}

/**
 * Removes an incremental rem from the session cache.
 *
 * Use this when a rem is no longer incremental (powerup removed) or deleted.
 *
 * @param plugin Plugin instance
 * @param remId The ID of the rem to remove from cache
 * @returns Promise that resolves when the cache is updated
 */
export async function removeIncrementalRemCache(
  plugin: RNPlugin,
  remId: string
): Promise<void> {
  if (await isSuperLightMode(plugin)) return;
  // FORK (#44): shares the write chain with updateIncrementalRemCache — the two
  // mutate the same key, so serialising only one of them would be pointless.
  return withCacheLock(async () => {
    const allRems: IncrementalRem[] =
      (await plugin.storage.getSession(allIncrementalRemKey)) || [];
    const updatedAllRems = allRems.filter((r) => r.remId !== remId);
    await writeIncRemCaches(plugin, updatedAllRems);
    knownIncRemIds.delete(remId);
  });
}

// ── Loading ─────────────────────────────────────────────────────────────────

/**
 * Rems read at once on a load. Each read is a short chain of mostly sequential
 * calls, so this is roughly the number of calls the load keeps in flight. The
 * bridge serves calls at a fixed rate whatever the scheduling (see
 * lib/updated_at_probe.ts), so a small window costs the load almost nothing — and
 * it is what lets a widget's call get answered in milliseconds instead of waiting
 * behind thousands (the old 500-Rem Promise.all batches kept ~5,000 in flight).
 */
export const LOAD_CONCURRENCY = 24; // FORK: exported, with the function below, for hand_tagged.ts

/** Reused entries compared against the database before trusting the copy. */
const WARM_SELF_CHECK_SAMPLE = 100;

/** More disagreements than this share of the sample means the copy is wrong in bulk. */
const WARM_SELF_CHECK_MAX_MISMATCH_SHARE = 0.05;

/** The copy (~8 MB) is written this long after a load, clear of the startup rush. */
const PERSIST_DELAY_MS = 30_000;

export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

async function readIncRems(plugin: RNPlugin, rems: PluginRem[]): Promise<IncrementalRem[]> {
  const read = await mapWithConcurrency(rems, LOAD_CONCURRENCY, (rem) =>
    getIncrementalRemFromRem(plugin, rem, { knownTagged: true }).catch((err) => {
      console.warn('[IncRem Cache] Failed to read', rem._id, err);
      return null;
    })
  );
  return read.filter((r): r is IncrementalRem => r !== null);
}

/**
 * Whether a stored entry still matches the database. History is compared by
 * length and last date, which every review and priority change moves. One
 * drift is not a disagreement: an IncRem with no next-rep date at all resolves
 * to "due now" (today's midnight), so its live value moves forward every day.
 */
export function sameEntry(stored: IncrementalRem, live: IncrementalRem, startOfToday: number): boolean { // FORK (2026-12-31): exported
  if (stored.priority !== live.priority) return false;
  if ((stored.rotation ?? '') !== (live.rotation ?? '')) return false; // FORK (Deviation 4): the fork's Rotation slot
  if ((stored.prioritySource ?? 'slot') !== (live.prioritySource ?? 'slot')) return false;
  if ((stored.createdAt ?? null) !== (live.createdAt ?? null)) return false;
  const sh = stored.history ?? [];
  const lh = live.history ?? [];
  if (sh.length !== lh.length) return false;
  if (sh.length > 0 && sh[sh.length - 1]?.date !== lh[lh.length - 1]?.date) return false;
  if (stored.nextRepDate !== live.nextRepDate) {
    const dueNowDrift = live.nextRepDate === startOfToday && stored.nextRepDate <= live.nextRepDate;
    if (!dueNowDrift) return false;
  }
  return true;
}

type WarmLoad = {
  entries: IncrementalRem[];
  /** Whether the entries differ from the stored copy (so it must be rewritten). */
  changed: boolean;
  builtAt: number;
};

/**
 * Builds the cache from the stored copy, reading only the IncRems that changed.
 * Returns null to mean "cold load": no usable copy, a copy past its age, or a
 * self-check that disagrees with the database in bulk.
 */
async function tryWarmLoad(
  plugin: RNPlugin,
  taggedRem: PluginRem[],
  dirty: Set<string>
): Promise<WarmLoad | null> {
  const store = await loadPersistedIncRems(plugin);
  if (!store) return null;

  const age = Date.now() - store.meta.builtAt;
  if (age > INCREM_MAX_WARM_STORE_AGE_MS) {
    console.log(
      `[IncRem Cache] Stored copy was last fully read ${Math.round(age / 86400000)}d ago ` +
        `(max ${INCREM_MAX_WARM_STORE_AGE_MS / 86400000}d) — cold load to pick up any off-device hand edits.`
    );
    return null;
  }

  // FORK (2026-12-23, R-041 lead a): by value where the copy has one (persistence.ts, `updatedAt`);
  // upstream's rule for a copy written before that.
  const changedSinceCopy = (rem: PluginRem): boolean => {
    if (typeof rem.updatedAt !== 'number') return false;
    const stored = store.updatedAt?.get(rem._id);
    return stored !== undefined ? rem.updatedAt !== stored : rem.updatedAt > store.meta.syncedAt;
  };
  // FORK (R-041 lead b): a priority that could not be read from its slot when the copy was made (a
  // start-up while RemNote was still syncing, say) was served from the copy for up to a week.
  const readPoorly = (rem: PluginRem): boolean =>
    (store.byRem.get(rem._id)!.prioritySource ?? 'slot') !== 'slot';

  const reusable: PluginRem[] = [];
  const mustRead: PluginRem[] = [];
  for (const rem of taggedRem) {
    if (!store.byRem.has(rem._id)) mustRead.push(rem); // made incremental since the copy
    else if (dirty.has(rem._id)) mustRead.push(rem); // changed while the plugin was running
    else if (changedSinceCopy(rem) || readPoorly(rem)) mustRead.push(rem); // FORK
    else reusable.push(rem);
  }

  console.log(
    `[IncRem Cache] Warm start: ${reusable.length} IncRems from the stored copy, ${mustRead.length} to re-read ` +
      `(${dirty.size} in the dirty set; last full read ${Math.round(age / 60000)}min ago).`
  );

  // Spot-check an even spread of the reused majority.
  const step = Math.max(1, Math.floor(reusable.length / WARM_SELF_CHECK_SAMPLE));
  const sample: PluginRem[] = [];
  for (let i = 0; i < reusable.length && sample.length < WARM_SELF_CHECK_SAMPLE; i += step) {
    sample.push(reusable[i]);
  }
  const startOfToday = new Date().setHours(0, 0, 0, 0);
  const live = await readIncRems(plugin, sample);
  const liveById = new Map(live.map((r) => [r.remId, r]));
  const mismatched = new Map<string, IncrementalRem | null>();
  for (const rem of sample) {
    const fresh = liveById.get(rem._id) ?? null;
    if (!fresh || !sameEntry(store.byRem.get(rem._id)!, fresh, startOfToday)) mismatched.set(rem._id, fresh);
  }
  if (mismatched.size > Math.max(1, Math.floor(sample.length * WARM_SELF_CHECK_MAX_MISMATCH_SHARE))) {
    console.warn(
      `[IncRem Cache] Warm start self-check failed: ${mismatched.size}/${sample.length} sampled IncRems ` +
        `disagree with the stored copy (e.g. ${[...mismatched.keys()].slice(0, 3).join(', ')}). Cold load.`
    );
    return null;
  }
  if (mismatched.size > 0) {
    console.log(
      `[IncRem Cache] Self-check: ${mismatched.size}/${sample.length} sampled IncRems had changed ` +
        `without a trace (${[...mismatched.keys()].join(', ')}) — refreshed from the database.`
    );
  }

  const reread = await readIncRems(plugin, mustRead);
  const entries: IncrementalRem[] = [];
  for (const rem of reusable) {
    if (mismatched.has(rem._id)) {
      const fresh = mismatched.get(rem._id);
      if (fresh) entries.push(fresh);
    } else {
      entries.push(store.byRem.get(rem._id)!);
    }
  }
  entries.push(...reread);

  const changed = mustRead.length > 0 || mismatched.size > 0 || entries.length !== store.byRem.size;
  return { entries, changed, builtAt: store.meta.builtAt };
}

/**
 * Loads all Rems tagged with the Incremental powerup into the session cache.
 *
 * Warm when it can (lib/incremental_rem/persistence.ts): the stored copy, with
 * only the IncRems that changed read again. Cold otherwise: every IncRem read,
 * LOAD_CONCURRENCY at a time. Either way the copy is written again shortly after.
 */
export async function loadIncrementalRemCache(
  plugin: ReactRNPlugin,
  opts?: { forceCold?: boolean }
): Promise<IncrementalRem[]> {
  if (await isSuperLightMode(plugin)) {
    // Guard for every caller (the tracker, the reload key, debug commands).
    console.log('[IncRem Cache] Super Light Mode: no IncRem cache on this device.');
    return [];
  }
  loadsRunning++; // FORK (2026-12-23, R-061): no catch-up pass meanwhile
  try {
    return await loadIncRems(plugin, opts);
  } finally {
    loadsRunning--;
  }
}

/** FORK (2026-12-23): the load itself, upstream's body of loadIncrementalRemCache. */
async function loadIncRems(plugin: ReactRNPlugin, opts?: { forceCold?: boolean }): Promise<IncrementalRem[]> {
  console.log('[IncRem Cache] Loading started...' + (opts?.forceCold ? ' (FORCED COLD)' : ''));
  // Taken before anything is read, so a change made while the load runs is newer
  // than syncedAt and gets re-read next time.
  const startTime = Date.now();
  const powerup = await plugin.powerup.getPowerupByCode(powerupCode);
  const taggedRem = (await powerup?.taggedRem()) || [];
  // FORK (2026-12-23, R-061): as they are BEFORE the reads below, so that a change made meanwhile
  // shows as one afterwards.
  const updatedAt = new Map<string, number>();
  for (const rem of taggedRem) if (typeof rem.updatedAt === 'number') updatedAt.set(rem._id, rem.updatedAt);
  // FORK (Deviation 13, 10297b3 sync): the warm start is off unless FORK_FEATURES.warmStartCache
  // — see that flag for why (a priority changed on another device leaves no trace here).
  const dirty = FORK_FEATURES.warmStartCache
    ? await snapshotIncRemDirtySet(plugin).catch(() => new Set<string>())
    : new Set<string>();

  let warm: WarmLoad | null = null;
  if (FORK_FEATURES.warmStartCache && !opts?.forceCold) {
    try {
      warm = await tryWarmLoad(plugin, taggedRem, dirty);
    } catch (err) {
      console.warn('[IncRem Cache] Warm start failed — cold load.', err);
    }
  }
  const updatedAllRem = warm ? warm.entries : await readIncRems(plugin, taggedRem);

  // FORK (#44): take the lock for the final swap too. This runs for seconds over
  // a large KB, and writing the whole collection outside the chain would discard
  // any per-rem update made while it was loading. Upstream's writeIncRemCaches
  // does the actual write so the slim projection stays in sync.
  await withCacheLock(async () => {
    await writeIncRemCaches(plugin, updatedAllRem);
  });
  await plugin.storage.setSession('inc_rem_cache_fully_loaded', true);

  // Refresh this realm's fast-path index from the authoritative load.
  knownIncRemIds.clear();
  for (const r of updatedAllRem) knownIncRemIds.add(r.remId);
  knownIncRemIdsPopulated = true;
  updatedAtWhenRead = new Map(updatedAt); // FORK (2026-12-23, R-061)

  const elapsed = Date.now() - startTime;
  console.log(
    `[IncRem Cache] Loading complete (${warm ? 'WARM' : 'COLD'}): ${updatedAllRem.length} IncRems loaded in ${elapsed}ms`
  );

  // FORK: no stored copy is kept while the warm start is off (it is ~8 MB of local storage
  // on a large knowledge base, and nothing would read it).
  if (!FORK_FEATURES.warmStartCache) return updatedAllRem;

  const builtAt = warm ? warm.builtAt : startTime;
  const entriesToWrite = warm && !warm.changed ? null : updatedAllRem;
  setTimeout(() => {
    persistIncRemStore(plugin, entriesToWrite, updatedAllRem.length, builtAt, startTime, dirty, updatedAt).catch((err) =>
      console.error('[IncRem store] persist failed:', err)
    );
  }, PERSIST_DELAY_MS);

  return updatedAllRem;
}

// ── Catching up ─────────────────────────────────────────────────────────────
// FORK (2026-12-23, R-061 and R-068, both reproduced live).
//
// The cache is loaded once, at start-up, and from then on kept by whoever writes a Rem HERE. What
// changes without this plugin writing it never reached it before the next start:
//  - a review, a new Incremental Rem or a dismissal on another device. RemNote fires no event for
//    the synced Rem (measured with two sessions: GlobalRemChanged came for the two Daily Documents
//    only), so a listener cannot help. The item went on counting as due, or was never offered;
//  - a deleted Rem, a tag taken off or put on by hand, a property row edited by hand;
//  - a write lost between two frames (the lock above covers one frame).
//
// The list of tagged Rems arrives in one call with each Rem's `updatedAt` (about 30 ms for 1,650 of
// them), and that value moves with every review and priority change, synced ones included. So a pass
// costs that call, plus the slots of the Rems whose value is not the one last read. It is compared
// for being different, not newer: it is the other device's clock.

/** Each tagged Rem's `updatedAt` as of the last time its slots were read into the cache here. */
let updatedAtWhenRead = new Map<string, number>();
let loadsRunning = 0;
let catchUpRunning = false;
/**
 * (2026-12-26) The date and priority the last pass wrote, by Rem. The answer row's frame reads the whole list,
 * changes its own item and writes the list back; the lock above covers one frame. A pass that wrote in
 * between was undone, and as it had noted those Rems as read, no later pass looked at them again.
 */
let writtenByLastPass = new Map<string, Pick<SlimIncRem, 'nextRepDate' | 'priority'>>();

/** A history entry this young may belong to a write still under way in another frame. */
const CATCH_UP_IN_FLIGHT_MS = 60_000;

/** (2026-12-28) Rems that the last pass left off the list, because they had gone from it while it was reading. */
const leftOffOnce = new Set<string>();

const lastEntryAt = (r: IncrementalRem): number => r.history?.[r.history.length - 1]?.date ?? 0;

/**
 * Brings the cache up to date with the Rems themselves. In the index widget only, whose load it
 * continues; does nothing before that load, during one, or while a plugin job is writing.
 */
export async function catchUpIncRemCache(plugin: RNPlugin, why: string): Promise<void> {
  if (!knownIncRemIdsPopulated || loadsRunning > 0 || catchUpRunning) return;
  catchUpRunning = true;
  const startedAt = Date.now();
  // (2026-12-26) Taken off the list of marks and not dealt with yet. A mark is the only sign of a property row
  // edited by hand, so what is left here goes back for the next pass, also when this one fails.
  let marked = new Set<string>();
  try {
    if ((await isSuperLightMode(plugin)) || (await isOperationSuppressed(plugin))) return;

    // The cached ids first and the tagged Rems second: a Rem made incremental in between is then
    // read, never taken for one that has lost its tag.
    const slim = (await plugin.storage.getSession<SlimIncRem[]>(allIncrementalRemSlimKey)) || [];
    const cachedIds = new Set(slim.map((r) => r.remId));
    const undone = new Set<string>(); // what the last pass wrote and is not there any more
    for (const r of slim) {
      const w = writtenByLastPass.get(r.remId);
      if (w && (w.nextRepDate !== r.nextRepDate || w.priority !== r.priority)) undone.add(r.remId);
    }
    const powerup = await plugin.powerup.getPowerupByCode(powerupCode);
    const tagged = (await powerup?.taggedRem()) || [];
    if (tagged.length === 0) return; // RemNote is not ready; not a knowledge base without any

    marked = takeMarkedSinceCatchUp();
    const toRead = tagged.filter(
      (rem) =>
        !cachedIds.has(rem._id) ||
        marked.has(rem._id) ||
        undone.has(rem._id) ||
        rem.updatedAt !== updatedAtWhenRead.get(rem._id)
    );

    // Cached and no longer tagged: asked one by one, so that a list RemNote cut short removes nothing.
    const taggedIds = new Set(tagged.map((rem) => rem._id));
    const missing = [...cachedIds].filter((id) => !taggedIds.has(id));
    const gone = new Set<string>();
    const unsaved = new Set<string>();
    await mapWithConcurrency(missing, LOAD_CONCURRENCY, async (id) => {
      const rem = await plugin.rem.findOne(id);
      if (rem && (await rem.hasPowerup(powerupCode))) {
        if (marked.has(id)) unsaved.add(id); // (2026-12-28) not read in this pass, so its mark stays
        return;
      }
      // (2026-12-26) Changed on this device: its tag may have gone while the change listener stood down for a
      // job, and then nobody has kept its history. The entry stays until that is done.
      if (rem && marked.has(id)) {
        try {
          await keepHistoryOfUntagged(plugin, rem);
        } catch (err) {
          console.warn('[IncRem Cache] could not keep the history of a Rem that lost its tag', id, err);
          unsaved.add(id);
          return;
        }
      }
      gone.add(id);
    });

    const fresh = await readIncRems(plugin, toRead);
    if (loadsRunning > 0) return; // a full load started meanwhile and will replace everything
    const readIds = new Set(fresh.map((r) => r.remId));
    // (2026-12-26) Nothing to compare: the whole list (~8 MB) stays where it is.
    if (fresh.length === 0 && gone.size === 0) {
      marked = new Set(toRead.map((rem) => rem._id).filter((id) => marked.has(id)));
      unsaved.forEach((id) => marked.add(id));
      writtenByLastPass = new Map();
      return;
    }

    const startOfToday = new Date().setHours(0, 0, 0, 0);
    const underWay = new Set<string>();
    const writes: typeof writtenByLastPass = new Map(); // (2026-12-26)
    let updated = 0;
    let added = 0;
    let removed = 0;
    await applyIncRemCacheChanges(plugin, (current) => {
      const cached = new Map(current.map((r) => [r.remId, r]));
      const changes: IncRemCacheChangeMap = new Map();
      for (const entry of fresh) {
        const old = cached.get(entry.remId);
        if (old && lastEntryAt(old) > lastEntryAt(entry) && lastEntryAt(old) > startedAt - CATCH_UP_IN_FLIGHT_MS) {
          underWay.add(entry.remId); // written here just now, after our read: the cache is ahead
          continue;
        }
        // (2026-12-26) Taken off the list while this pass was reading it: dismissed here. It stays off.
        // (2026-12-28) For one pass. The full list and the slim one are two writes, and when only the full one was refused
        // the Rem looked like this at every pass, and was missing from the Rems Table until a restart.
        if (!old && cachedIds.has(entry.remId) && !leftOffOnce.has(entry.remId)) {
          leftOffOnce.add(entry.remId);
          underWay.add(entry.remId);
          continue;
        }
        leftOffOnce.delete(entry.remId);
        // FORK (2026-12-31): the tag and nothing on it. Taken off and typed again by hand a moment ago, it is filled in from this
        // list, which has the only copy of what stood on it (register/events.ts, hand_tagged.ts). A history that was emptied in
        // the Repetition History is another thing: the priority is there.
        if (old?.history?.length && !entry.history?.length && entry.prioritySource === 'fallback') {
          underWay.add(entry.remId);
          continue;
        }
        if (old && sameEntry(old, entry, startOfToday)) continue;
        changes.set(entry.remId, entry);
        writes.set(entry.remId, toSlim(entry));
        if (old) updated++;
        else added++;
      }
      for (const id of gone) {
        if (!cached.has(id)) continue;
        changes.set(id, null);
        removed++;
      }
      return changes;
    });

    writtenByLastPass = writes;
    marked = new Set(
      toRead.map((rem) => rem._id).filter((id) => marked.has(id) && (!readIds.has(id) || underWay.has(id)))
    );
    unsaved.forEach((id) => marked.add(id));
    for (const rem of toRead) {
      if (readIds.has(rem._id) && !underWay.has(rem._id) && typeof rem.updatedAt === 'number') {
        updatedAtWhenRead.set(rem._id, rem.updatedAt);
      }
    }
    for (const id of gone) updatedAtWhenRead.delete(id);

    if (updated + added + removed > 0) {
      console.log(
        `[IncRem Cache] Caught up (${why}): ${updated} changed, ${added} new, ${removed} no longer incremental ` +
          `(${toRead.length} read again, ${Date.now() - startedAt}ms)`
      );
    }
  } catch (err) {
    console.warn('[IncRem Cache] catching up failed; the next pass tries again', err);
  } finally {
    markAgainForCatchUp(marked); // (2026-12-26)
    catchUpRunning = false;
  }
}

/** Removes a Rem's entry if the cache still has one; costs one small read when it has not. */
export async function dropIncRemFromCache(plugin: RNPlugin, remId: string): Promise<void> {
  if (await isSuperLightMode(plugin)) return;
  const slim = (await plugin.storage.getSession<SlimIncRem[]>(allIncrementalRemSlimKey)) || [];
  if (slim.some((r) => r.remId === remId)) await removeIncrementalRemCache(plugin, remId);
  else knownIncRemIds.delete(remId);
}
