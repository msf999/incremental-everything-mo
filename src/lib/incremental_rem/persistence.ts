// lib/incremental_rem/persistence.ts
//
// The local-storage copy of the IncRem cache that lets a startup skip most of
// the load: the same design as the card-priority store
// (lib/card_priority/persistence.ts — read its header first), applied to IncRems.
//
// WHY
//
// A cold load reads every IncRem's slots: hasPowerup, two Daily Document date
// references (rich text → findOne → Date, three calls each), the history and the
// priority — about ten bridge calls per IncRem, ~66,000 on a 6,500-IncRem
// library. The stall diagnostics caught that flood at startup: 8,700 calls in
// 10 s, 536 in flight, and a widget waiting 12 s for a single answer while the
// plugin's other frames queued behind it.
//
// Unlike the card-priority cache, nothing an IncRem entry holds moves with the
// clock — nextRepDate, priority, history and createdAt change only when someone
// writes to the Rem — so a stored entry can be served as it is.
//
// THE CHANGE SIGNALS
//
// 1. `updatedAt`, free in the taggedRem() payload. Every review writes the hidden
//    History slot, and every priority change records a 'priorityChange' entry
//    there too (setIncRemPriority); hidden slot values live on the tagged Rem
//    itself, so those writes move its updatedAt. Covers plugin writes made on
//    other devices, which arrive by sync.
// 2. The dirty set, for what updatedAt misses: a hand edit of the visible
//    Priority or Next Rep Date row changes a CHILD Rem (the property), not the
//    IncRem. The index's GlobalRemChanged listener records the IncRem (directly,
//    or through the property child's parent) for the next startup to re-read.
// 3. A self-check of a sample against the database, and a full rebuild after
//    MAX_WARM_STORE_AGE_MS, for whatever leaves no trace (a hand edit made on
//    another device).
//
// SHAPE
//
// Two keys per knowledge base: the entries (one array, ~8 MB, mostly history) and
// a small meta key. The entries are rewritten only when the load changed
// something, because writing 8 MB costs a second or two of bridge time; the meta
// key advances syncedAt on every load. builtAt (last FULL read) and syncedAt
// (baseline for the updatedAt delta) are kept apart for the reason given in the
// card-priority store: one timestamp doing both jobs silently disables the
// staleness rebuild.

import { RNPlugin, RemId } from '@remnote/plugin-sdk';
import { IncrementalRem } from './types';
import { FORK_FEATURES } from '../fork_gates'; // FORK (Deviation 13, 10297b3 sync)
import { isSuperLightModeKnownActive } from '../super_light';
import { asOneUndoStep } from '../one_undo_step'; // FORK (2026-12-31)

/** Bump to invalidate every stored copy after a shape change. */
export const INCREM_STORE_VERSION = 2; // FORK (2026-12-30): a history entry can carry `rotation`

/** Past this age since the last full read, the next load is a cold one. */
export const INCREM_MAX_WARM_STORE_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const ROWS_KEY_PREFIX = 'increm-store-rows';
const META_KEY_PREFIX = 'increm-store-meta';
const DIRTY_KEY_PREFIX = 'increm-store-dirty';
const UPDATED_AT_KEY_PREFIX = 'increm-store-updated-at'; // FORK (2026-12-23, R-041 lead a)

/**
 * At most one dirty-set flush per this interval (a throttle, not a debounce).
 * FORK (2026-12-31): 30 s, and not at once either; upstream has 5 s. For RemNote it is an undo step, on top of the value that
 * has just been typed into a row: the first Cmd+Z did nothing.
 */
const DIRTY_FLUSH_THROTTLE_MS = 30_000;

export interface IncRemStoreMeta {
  version: number;
  kbId: string;
  /** When the data was last read from the database IN FULL. Only a cold load advances it. */
  builtAt: number;
  /** When the copy was last brought up to date: the baseline for the updatedAt delta. */
  syncedAt: number;
  count: number;
}

export interface LoadedIncRemStore {
  meta: IncRemStoreMeta;
  byRem: Map<RemId, IncrementalRem>;
  /**
   * FORK (2026-12-23, R-041 lead a): the `updatedAt` each stored entry's Rem had when it was read;
   * null for a copy written before 1.0.318. `updatedAt` is the clock of the device that made the
   * change, so "newer than my last sync" misses a review made offline elsewhere before this
   * device's last start and synced after it. "Not the value I stored" does not.
   */
  updatedAt: Map<RemId, number> | null;
}

async function currentKbId(plugin: RNPlugin): Promise<string | null> {
  try {
    return (await plugin.kb.getCurrentKnowledgeBaseData())?._id ?? null;
  } catch {
    return null;
  }
}

const rowsKey = (kbId: string) => `${ROWS_KEY_PREFIX}::${kbId}`;
const metaKey = (kbId: string) => `${META_KEY_PREFIX}::${kbId}`;
const dirtyKey = (kbId: string) => `${DIRTY_KEY_PREFIX}::${kbId}`;
const updatedAtKey = (kbId: string) => `${UPDATED_AT_KEY_PREFIX}::${kbId}`; // FORK

// ── Dirty set ───────────────────────────────────────────────────────────────

/** Marked in this realm and not yet flushed. */
let pendingDirty = new Set<RemId>();
/** Marked in this realm since the current load took its snapshot of the stored set. */
let markedSinceSnapshot = new Set<RemId>();
/** FORK (2026-12-23, R-061): marked in this realm since the last catch-up pass (cache.ts). */
let markedSinceCatchUp = new Set<RemId>();
let dirtyFlushTimer: ReturnType<typeof setTimeout> | null = null;
/** FORK (2026-12-31): each Rem's `updatedAt` as the stored copy has it; undefined until this realm has read or written one. */
let storedUpdatedAt: Map<RemId, number> | undefined;

/**
 * Records that an IncRem changed, for the next startup to re-read. Synchronous
 * and cheap: it runs on the GlobalRemChanged hot path. Marking a Rem that turns
 * out not to be an IncRem is harmless — the next load only looks at tagged Rems.
 */
export function markIncRemDirty(
  plugin: RNPlugin,
  remId: RemId,
  /**
   * FORK (2026-12-31, reproduced live): false for a change that moves the Rem's own `updatedAt`, by which the next start reads
   * it anew all the same. The mark is needed for a value typed into a property row, a Rem of its own. For RemNote a write to
   * local storage is an undo step: it lay on top of what had been typed, and the first Cmd+Z did nothing.
   */
  { stored = true }: { stored?: boolean } = {}
): void {
  // FORK: nothing reads the dirty set while the warm start is off — skip its local-storage
  // flushes (this runs on the GlobalRemChanged hot path).
  if (!FORK_FEATURES.warmStartCache) return;
  // No stored copy to keep honest in Super Light Mode (lib/super_light.ts).
  if (isSuperLightModeKnownActive()) return;
  markedSinceSnapshot.add(remId);
  markedSinceCatchUp.add(remId); // FORK (2026-12-23, R-061)
  if (!stored) return; // FORK (2026-12-31)
  pendingDirty.add(remId);
  if (dirtyFlushTimer) return;
  dirtyFlushTimer = setTimeout(() => {
    dirtyFlushTimer = null;
    flushIncRemDirtySet(plugin).catch((err) =>
      console.error('[IncRem store] dirty-set flush failed:', err)
    );
  }, DIRTY_FLUSH_THROTTLE_MS);
}

/**
 * FORK (2026-12-31): whether the next start would take the stored entry as it is. A Rem that has itself changed since the copy
 * was written (a review, a dismissal, Opt+X and its undo) is read again by its `updatedAt`, mark or not.
 */
async function needsMark(plugin: RNPlugin, id: RemId): Promise<boolean> {
  if (!storedUpdatedAt) return true;
  const rem = await plugin.rem.findOne(id).catch(() => null); // refused: marked, to be safe
  return rem === null || (!!rem && rem.updatedAt === storedUpdatedAt.get(id));
}

/**
 * FORK (2026-12-23, R-061): the ids marked since this was last asked. A hand edit of a property row
 * changes a child of the Incremental Rem and not its `updatedAt`, so the catch-up pass needs them.
 */
export function takeMarkedSinceCatchUp(): Set<RemId> {
  const marked = markedSinceCatchUp;
  markedSinceCatchUp = new Set();
  return marked;
}

/** FORK (2026-12-26): puts back the marks a pass took and could not act on, for the next one. */
export function markAgainForCatchUp(ids: Iterable<RemId>): void {
  for (const id of ids) markedSinceCatchUp.add(id);
}

/** Merges this realm's pending ids into the stored set (never overwrites it). */
export async function flushIncRemDirtySet(plugin: RNPlugin): Promise<void> {
  if (pendingDirty.size === 0) return;
  const kbId = await currentKbId(plugin);
  if (!kbId) return;
  const flushing = pendingDirty;
  pendingDirty = new Set();
  try {
    const existing = (await plugin.storage.getLocal<RemId[]>(dirtyKey(kbId))) || [];
    // FORK (2026-12-31, reproduced live): nothing new, nothing written. For RemNote a write to local storage is an undo step.
    const known = new Set(existing);
    const fresh: RemId[] = [];
    for (const id of flushing) if (!known.has(id) && (await needsMark(plugin, id))) fresh.push(id);
    if (fresh.length === 0) return;
    await plugin.storage.setLocal(dirtyKey(kbId), [...existing, ...fresh]);
  } catch (err) {
    flushing.forEach((id) => pendingDirty.add(id));
    throw err;
  }
}

/**
 * Flushes, then reads the stored set: the ids a load must re-read. Starts the
 * "marked since snapshot" window, so ids marked while the load runs survive the
 * clear that follows the persist.
 */
export async function snapshotIncRemDirtySet(plugin: RNPlugin): Promise<Set<RemId>> {
  await flushIncRemDirtySet(plugin);
  markedSinceSnapshot = new Set();
  const kbId = await currentKbId(plugin);
  if (!kbId) return new Set();
  return new Set((await plugin.storage.getLocal<RemId[]>(dirtyKey(kbId))) || []);
}

/**
 * Removes the snapshot's ids from the stored set once the copy holds them,
 * keeping any id marked again since the snapshot was taken.
 */
async function clearSnapshotFromDirtySet(
  plugin: RNPlugin,
  kbId: string,
  snapshot: Set<RemId>
): Promise<void> {
  await flushIncRemDirtySet(plugin);
  const stored = (await plugin.storage.getLocal<RemId[]>(dirtyKey(kbId))) || [];
  const keep = stored.filter((id) => !snapshot.has(id) || markedSinceSnapshot.has(id));
  if (keep.length === stored.length) return; // FORK (2026-12-31): an undo step for nothing
  await plugin.storage.setLocal(dirtyKey(kbId), keep);
}

// ── Persisted copy ──────────────────────────────────────────────────────────

/**
 * Reads the copy for the current KB, or null (meaning "cold load") when it is
 * absent, of another schema version, or of another knowledge base. Staleness is
 * the caller's policy.
 */
export async function loadPersistedIncRems(plugin: RNPlugin): Promise<LoadedIncRemStore | null> {
  const kbId = await currentKbId(plugin);
  if (!kbId) return null;

  const meta = await plugin.storage.getLocal<IncRemStoreMeta>(metaKey(kbId));
  if (!meta) return null;
  if (meta.version !== INCREM_STORE_VERSION) {
    console.log(`[IncRem store] version ${meta.version} != ${INCREM_STORE_VERSION} — cold load.`);
    return null;
  }
  if (meta.kbId !== kbId) {
    console.warn('[IncRem store] copy belongs to another KB — cold load.');
    return null;
  }

  const rows = await plugin.storage.getLocal<IncrementalRem[]>(rowsKey(kbId));
  if (!Array.isArray(rows) || rows.length !== meta.count) {
    console.warn(
      `[IncRem store] entries missing or incomplete (${Array.isArray(rows) ? rows.length : 'none'} ` +
        `of ${meta.count}) — cold load.`
    );
    return null;
  }

  const byRem = new Map<RemId, IncrementalRem>();
  // FORK (2026-11-15, review 3 #5): each row is checked against the CURRENT schema. A stored copy
  // outlives the plugin version that wrote it (up to INCREM_MAX_WARM_STORE_AGE_MS), and a row
  // the schema would now reject, or one missing a field it now has, went into the session cache
  // unchecked — for every Rem whose `updatedAt` had not moved. A row that does not fit is left
  // out, which makes the warm load read that Rem afresh (cache.ts: "not in the copy").
  let unfit = 0;
  for (const row of rows) {
    if (!row || typeof row.remId !== 'string') continue;
    const parsed = IncrementalRem.safeParse(row);
    if (parsed.success) byRem.set(row.remId, parsed.data);
    else unfit++;
  }
  if (unfit > 0) {
    console.warn(`[IncRem store] ${unfit} stored entr${unfit === 1 ? 'y does' : 'ies do'} not fit the current shape — read afresh.`);
  }
  // FORK (2026-12-23, R-041 lead a)
  const updatedAt = await plugin.storage.getLocal<Record<RemId, number>>(updatedAtKey(kbId));
  storedUpdatedAt = updatedAt ? new Map(Object.entries(updatedAt)) : undefined; // FORK (2026-12-31)
  return { meta, byRem, updatedAt: storedUpdatedAt ?? null };
}

/**
 * Writes the copy after a load.
 *
 * @param entries the full list, or null to keep the stored entries (the load
 *   changed nothing) and advance only the meta key.
 * @param builtAt the previous builtAt on a warm load, the load's start on a cold one.
 * @param syncedAt when the load STARTED reading, so anything changed while it ran
 *   is re-read next time.
 * @param dirtySnapshot the ids the load re-read, cleared from the stored set.
 * @param updatedAt FORK (2026-12-23): each tagged Rem's `updatedAt` as the load saw it.
 */
export async function persistIncRemStore(
  plugin: RNPlugin,
  entries: IncrementalRem[] | null,
  count: number,
  builtAt: number,
  syncedAt: number,
  dirtySnapshot: Set<RemId>,
  updatedAt: Map<RemId, number>
): Promise<void> {
  const startedAt = Date.now();
  const kbId = await currentKbId(plugin);
  if (!kbId) {
    console.warn('[IncRem store] no KB id — skipping persist.');
    return;
  }

  // FORK (2026-12-31, seen live): one step for RemNote's undo. It was four, half a minute after every start, and as many Cmd+Z
  // did nothing. (Called by the hidden frame alone, see ../one_undo_step.ts.)
  await asOneUndoStep(plugin, async () => {
    if (entries) await plugin.storage.setLocal(rowsKey(kbId), entries);
    // FORK (2026-12-23): after the entries. Cut off between the two, the next load finds values that
    // do not match and reads those Rems again; the other way round it would trust old entries.
    await plugin.storage.setLocal(updatedAtKey(kbId), Object.fromEntries(updatedAt));
    storedUpdatedAt = updatedAt; // FORK (2026-12-31)
    const meta: IncRemStoreMeta = { version: INCREM_STORE_VERSION, kbId, builtAt, syncedAt, count };
    await plugin.storage.setLocal(metaKey(kbId), meta);
    // Only after the copy is written: these ids are represented in it now.
    await clearSnapshotFromDirtySet(plugin, kbId, dirtySnapshot);
  });

  console.log(
    `[IncRem store] ${entries ? `persisted ${count} IncRems` : `entries unchanged (${count}), meta advanced`} ` +
      `in ${Date.now() - startedAt}ms`
  );
}

/** Drops the copy, so the next load is a cold one. */
export async function clearPersistedIncRems(plugin: RNPlugin): Promise<void> {
  const kbId = await currentKbId(plugin);
  if (!kbId) return;
  await plugin.storage.setLocal(metaKey(kbId), null);
  await plugin.storage.setLocal(rowsKey(kbId), null);
  await plugin.storage.setLocal(updatedAtKey(kbId), null); // FORK (2026-12-23)
  await plugin.storage.setLocal(dirtyKey(kbId), []);
}

/**
 * Super Light Mode: drops the copy a run outside the mode left on this device
 * (~8 MB). Looks at the small meta key first, so it costs one read once it is gone.
 */
export async function clearPersistedIncRemStore(plugin: RNPlugin): Promise<void> {
  const kbId = await currentKbId(plugin);
  if (!kbId) return;
  const meta = await plugin.storage.getLocal<IncRemStoreMeta>(metaKey(kbId));
  if (!meta) return;
  await clearPersistedIncRems(plugin);
  console.log(`[IncRem store] Super Light Mode: dropped the stored copy (${meta.count} IncRems).`);
}
