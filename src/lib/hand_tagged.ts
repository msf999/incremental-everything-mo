/**
 * FORK-ONLY (2026-12-23, owner request): Rems tagged #Incremental by hand.
 *
 * Pasting `Some text #[[Incremental]]` gives a Rem the tag and nothing else: no priority, no next date, no
 * rotation, no history. Such a Rem now gets what Opt+X gives one, a moment after it was tagged: the priority
 * and the rotation of the nearest incremental ancestor, else the defaults.
 *
 * Nothing that is there is written over. A Rem counts as tagged by hand only while it has no history, no next
 * date and no property row with a value the plugin cannot read; a priority or a rotation typed before this
 * runs stays.
 *
 * Only the device where the tag was added does this: RemNote raises GlobalRemChanged for changes made there
 * (read in its code: its own writes and undo) and not for what arrives by sync, so two devices that are open
 * together never both fill in one Rem.
 *
 * What was tagged before the plugin did this, or while it was not running, waits for the command "Fill In Empty
 * Properties" (fillInAll).
 */
import type { PluginRem, ReactRNPlugin, RichTextInterface } from '@remnote/plugin-sdk';
import { nextRepDateSlotCode, powerupCode, prioritySlotCode, repHistorySlotCode, rotationSlotCode } from './consts';
import { getIncrementalRemFromRem, initIncrementalRem } from './incremental_rem';
import { applyIncRemCacheChanges, LOAD_CONCURRENCY, mapWithConcurrency } from './incremental_rem/cache';
import type { IncrementalRem } from './incremental_rem/types';
import { isOperationSuppressed, SuppressionLease } from './operation_suppression';

/** Long enough for a paste to have settled, and for a tag taken back at once. */
const SETTLE_MS = 1500;
/** More Rems than this at once are an import: they stay out of the History tab's list. */
const FEW = 20;
/** The rows RemNote keeps under a tagged Rem (the History property is hidden and has none). */
const ROWS = ['Priority', 'Next Rep Date', 'Rotation', 'First Added'];

const waiting = new Set<string>();
/** Once per Rem and session: undoing it must not bring it back. */
const filled = new Set<string>();
let timer: ReturnType<typeof setTimeout> | undefined;
let running = false;

/** (2026-12-26) The tag has been taken off this Rem: put on once more, it is a new start. */
export function forgetHandTagged(remId: string): void {
  filled.delete(remId);
}

/** A Rem that carries the tag and has no history was changed here. */
export function noteHandTagged(plugin: ReactRNPlugin, remId: string): void {
  if (filled.has(remId)) return;
  waiting.add(remId);
  schedule(plugin, SETTLE_MS);
}

function schedule(plugin: ReactRNPlugin, ms: number, attempts = 0): void {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    // Another job of the plugin is writing: after it (a flag left behind must not stop this for good).
    if (running || (attempts < 30 && (await isOperationSuppressed(plugin)))) return schedule(plugin, 1000, attempts + 1);
    const ids = Array.from(waiting);
    waiting.clear();
    running = true;
    try {
      const { filled: count } = await fillIn(plugin, ids);
      if (count) console.log(`[HandTagged] gave ${count} Rem(s) tagged by hand their properties`);
    } catch (error) {
      console.error('[HandTagged] failed', error);
    } finally {
      running = false;
    }
  }, ms);
}

/**
 * What a Rem tagged by hand has already, or null for any other Rem. A row whose value the calls do not give
 * back means they cannot be trusted here (RemNote has lost track of such rows before), so it is left alone.
 */
export async function readHandTagged(
  plugin: ReactRNPlugin,
  rem: PluginRem
): Promise<{ priority?: number; rotation?: string } | null> {
  if (!(await rem.hasPowerup(powerupCode))) return null;
  const [history, date, priority, rotation, children] = await Promise.all([
    rem.getPowerupProperty(powerupCode, repHistorySlotCode),
    rem.getPowerupPropertyAsRichText(powerupCode, nextRepDateSlotCode),
    rem.getPowerupPropertyAsRichText(powerupCode, prioritySlotCode),
    rem.getPowerupPropertyAsRichText(powerupCode, rotationSlotCode),
    rem.getChildrenRem(),
  ]);
  if (history || date?.length) return null;
  const words = async (text?: RichTextInterface) => (text?.length ? (await plugin.richText.toString(text)).trim() : '');
  const own: Record<string, string> = { Priority: await words(priority), Rotation: await words(rotation) };
  for (const child of children ?? []) {
    const key = child.text?.length === 1 ? (child.text[0] as { i?: string; _id?: string }) : undefined;
    if (key?.i !== 'q' || !key._id || !child.backText?.length) continue;
    const definition = await plugin.rem.findOne(key._id);
    const name = await words(definition?.text);
    if (!ROWS.includes(name) || own[name]) continue;
    // (2026-12-26) A row of this tag, not one named alike of another tag on the Rem (a to-do's "Priority"):
    // a property is defined under its tag. Not knowing the tag, it is taken for one of ours.
    const incremental = (await plugin.powerup.getPowerupByCode(powerupCode).catch(() => undefined))?._id;
    if (!incremental || definition?.parent === incremental) return null;
  }
  const number = parseInt(own.Priority, 10);
  return { priority: Number.isNaN(number) ? undefined : number, rotation: own.Rotation || undefined };
}

/** An ancestor tagged in the same paste comes first: the Rems under it inherit from it. */
async function ancestorsFirst(plugin: ReactRNPlugin, rems: PluginRem[]): Promise<PluginRem[]> {
  if (rems.length < 2) return rems;
  const parents = new Map<string, string | null>();
  const depths = new Map<string, number>();
  for (const rem of rems) {
    let depth = 0;
    for (let id = rem.parent; id && depth < 100; id = parents.get(id) ?? null) {
      depth++;
      if (!parents.has(id)) parents.set(id, (await plugin.rem.findOne(id))?.parent ?? null);
    }
    depths.set(rem._id, depth);
  }
  return [...rems].sort((a, b) => depths.get(a._id)! - depths.get(b._id)!);
}

export interface FillInResult {
  filled: number;
  failed: number;
}

/** The command: every Rem of the knowledge base that is tagged by hand and still empty. */
export async function fillInAll(plugin: ReactRNPlugin): Promise<FillInResult> {
  while (running) await new Promise((resolve) => setTimeout(resolve, 200)); // a paste, being filled in
  running = true;
  try {
    const tagged = await (await plugin.powerup.getPowerupByCode(powerupCode))?.taggedRem();
    return await fillIn(plugin, (tagged ?? []).map((rem) => rem._id));
  } finally {
    running = false;
  }
}

/** Gives those of `ids` that are tagged by hand their properties. */
export async function fillIn(plugin: ReactRNPlugin, ids: string[]): Promise<FillInResult> {
  const rems = (await plugin.rem.findMany(ids)) ?? [];
  const empty = await mapWithConcurrency(rems, LOAD_CONCURRENCY, async (rem) => !!(await readHandTagged(plugin, rem)));
  const tagged = rems.filter((_, i) => empty[i]);
  if (!tagged.length) return { filled: 0, failed: 0 };

  let failed = 0;
  const lease = new SuppressionLease(plugin);
  const entries = new Map<string, IncrementalRem>();
  await lease.start();
  try {
    for (const rem of await ancestorsFirst(plugin, tagged)) {
      await lease.renew();
      try {
        const own = await readHandTagged(plugin, rem);
        if (!own) continue;
        filled.add(rem._id);
        await initIncrementalRem(plugin, rem, {
          handTagged: true,
          ...(own.priority !== undefined ? { priority: own.priority } : {}),
          rotation: own.rotation,
          recordCreation: tagged.length <= FEW,
          skipFlagManagement: true, // the lease above
          skipInitialCascade: true, // card priorities, off in this fork (cardSurface)
          deferCacheUpdate: true, // one write for all of them, below
        });
        const entry = await getIncrementalRemFromRem(plugin, rem);
        if (entry) entries.set(rem._id, entry);
      } catch (error) {
        failed++;
        filled.delete(rem._id); // (2026-12-26) the next change of the Rem, or the command, tries again
        console.error('[HandTagged] could not give this Rem its properties', rem._id, error);
      }
    }
    await applyIncRemCacheChanges(plugin, entries);
  } finally {
    await lease.release();
  }
  return { filled: entries.size, failed };
}
