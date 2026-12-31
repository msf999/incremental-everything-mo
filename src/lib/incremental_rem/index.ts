import {
  BuiltInPowerupCodes,
  PluginRem,
  QueueItemType, // FORK (2026-11-14)
  RichTextElementRemInterface,
  RNPlugin,
  ReactRNPlugin,
} from '@remnote/plugin-sdk';
import dayjs from 'dayjs';
import {
  powerupCode,
  nextRepDateSlotCode,
  prioritySlotCode,
  repHistorySlotCode,
  originalIncrementalDateSlotCode,
  firstAddedSlotCode,
  rotationSlotCode,
  defaultPriorityId,
  currentIncRemKey,
  incremReviewStartTimeKey,
  pendingQueueDashboardRefocusKey,
  dismissedPowerupCode,
  queueLeftAfterReviewKey, // FORK (2026-11-14)
  rotationWeekendId, // FORK (2026-11-21): which days a Rotation's weekend is
  skippedAwayFromKey, // FORK (2026-12-31)
} from '../consts';
import { recordQueueWidgetEvent } from '../queue_diagnostics'; // FORK (2026-11-14)
import { nextByRotation } from '../rotation'; // FORK (2026-11-14): Rotation in plain language
import { readRawPdfState, writeRawPdfState } from '../pdf_state';
import { getNextSpacingDateForRem, updateSRSDataForRem } from '../scheduler';
import { getInitialIntervalForRem } from '../scheduler_choice';
import { IncrementalRem, IncrementalRep, UNREADABLE_PRIORITY_FALLBACK, priorityStampFor } from './types';
import { FORK_FEATURES } from '../fork_gates';
import { tryParseJson, getDailyDocReferenceForDate, sleep } from '../utils';
import { getInitialPriority } from '../priority_inheritance';
import { stampNoteAndContext, setPendingReviewNote } from '../history_notes';
import { updateIncrementalRemCache } from './cache';
import { markIncRemDirty } from './persistence'; // FORK (10297b3 sync)
import { takeUpDismissedHistory } from '../dismissed'; // FORK (2026-12-26)
import { sayNotSaved, showNoticeSurely } from '../notice'; // FORK (2026-12-26)
import { readHistoryText } from '../history_slot'; // FORK (2026-12-28)
import { addDays } from '../calendar_days'; // FORK (2026-12-26)
import { registerRemsAsPdfKnown, registerRemsAsHtmlKnown, isHtmlSource } from '../pdfUtils';
import { syncPriorityBand } from '../priority_bands';
import { getIESetting } from '../settings';
import { PriorityChangeEvent, PRIORITY_HISTORY_COALESCE_MS } from '../priority_history';
import { beginQueueActionSuppression, endOperationSuppression } from '../operation_suppression'; // FORK (2026-10-10)

type ReviewOverrideOptions = {
  /**
   * If provided, force the next repetition to this timestamp (ms).
   */
  overrideNextRepDate?: number;
  /**
   * If provided, override the interval stored in history (in days).
   * Use together with overrideNextRepDate to keep metadata consistent.
   */
  overrideIntervalDays?: number;
};

export interface SetIncRemPriorityOptions {
  /**
   * Which gesture changed the priority — see lib/priority_history.ts. Recorded
   * on the 'priorityChange' history entry this write appends.
   */
  event?: PriorityChangeEvent;
  /**
   * Suppress the 'priorityChange' history entry.
   *
   * Pass `recordHistory: false` from any caller that writes its OWN history
   * entry carrying this priority — the reschedule popup, the editor review and
   * its timer, the Priority & Interval batch save. Two reasons, and the second
   * is the dangerous one:
   *
   *   1. Duplication. Their entry already says "rescheduled to 5d at priority
   *      45"; a bare 'priorityChange' beside it says the same thing twice.
   *   2. Clobbering. Those callers snapshot `incRem.history` BEFORE calling
   *      here and later write `[...snapshot, theirEntry]` back. An entry
   *      appended here in between is inside the write they are about to
   *      overwrite, so it would vanish — silently, and only sometimes.
   *
   * Defaults to TRUE, so a call site added later is recorded unless it opts
   * out. That is the direction that fails safely: a duplicate row is visible
   * and fixable, a missing one is not.
   */
  recordHistory?: boolean;
}

/**
 * THE write path for an Incremental Rem's priority. Use this instead of calling
 * `rem.setPowerupProperty(powerupCode, prioritySlotCode, …)` directly.
 *
 * Why it exists: the priority slot is not the only thing that has to move when a
 * priority changes — the table-cell badge is drawn from a `PriorityBand0–9`
 * powerup tag that mirrors the effective priority (see lib/priority_bands.ts),
 * and `effectivePriorityForBadge` reads the INCREMENTAL slot in preference to the
 * card-priority one for any rem carrying the IncRem powerup. Card priority got
 * this for free because every writer already went through `setCardPriority`,
 * which syncs the band internally. Incremental priority had no such chokepoint,
 * so each of eleven call sites was expected to remember `syncPriorityBand` — and
 * eight of them did not, leaving stale badges after batch priority changes, the
 * Priority & Interval batch save, reschedules, editor reviews and the list views.
 * Routing every writer through here makes that impossible to forget again.
 *
 * `syncPriorityBand` writes nothing when the band is already correct (and returns
 * early for the large majority of rems, which aren't band-eligible), so this is
 * cheap on the common path and cannot loop. A band-sync failure is logged and
 * swallowed: the badge is a derived mirror, and losing it must never cost the
 * caller the priority write that just succeeded.
 *
 * Static import of priority_bands, matching card_priority/index.ts: a dynamic
 * import() emits a chunk the RemNote index sandbox evaluates as a classic script,
 * which dies on `import.meta` (see the note atop register/tracker.ts).
 * priority_bands imports only consts + card_priority/types, so there is no cycle.
 *
 * Since the priority history landed, it is also where a priority-only change is
 * RECORDED — a 'priorityChange' entry in the rem's own History slot. The same
 * argument applies: the Alt+P popup, Quick Priority and the inline list editors
 * each used to change a priority and leave no trace of it whatsoever, and one
 * chokepoint is the only way that stays true for the next writer. See
 * {@link SetIncRemPriorityOptions.recordHistory} for the callers that opt out
 * because they write a richer entry of their own.
 */
/**
 * The rem's history slot as currently stored, unparsed by Zod.
 *
 * FORK (2026-08-14, bug-hunt #43). The paths that append a single entry used to
 * build their new array from `incRem.history` — the output of
 * `getIncrementalRemFromRem`, i.e. already Zod-parsed, so any key the schema does
 * not declare has been stripped from it. Writing that back persisted the loss and
 * clobbered anything appended since the object was read. Returns null when the
 * slot is missing or unparseable, so callers can fall back rather than wipe it.
 */
// Exported for the review-job runner (./review_jobs), which dismisses an unreadable Rem with it.
export async function readRemHistory(
  plugin: RNPlugin,
  remId: string
): Promise<IncrementalRep[] | null> {
  const rem = await plugin.rem.findOne(remId);
  if (!rem) return null;
  const raw = tryParseJson(await rem.getPowerupProperty(powerupCode, repHistorySlotCode));
  return Array.isArray(raw) ? (raw as IncrementalRep[]) : null;
}

export async function setIncRemPriority(
  plugin: RNPlugin,
  rem: PluginRem,
  priority: number,
  options?: SetIncRemPriorityOptions
): Promise<void> {
  // FORK (2026-10-10): priority-change history is an option (FORK_FEATURES.priorityChangeHistory)
  // — on since 2026-11-14, with the warm-start cache that needs it.
  const recordHistory = FORK_FEATURES.priorityChangeHistory && options?.recordHistory !== false;

  // FORK (bb758b8 sync, upstream bug): the schema bounds priority to 0-100, and one
  // out-of-range value makes IncrementalRem.safeParse fail — the rem vanishes
  // (2026-08-14 #10). Refuse garbage, clamp the rest.
  if (!Number.isFinite(priority)) {
    console.error('[IncRem] refusing a non-finite priority', rem._id, priority);
    return;
  }
  const newPriority = Math.min(100, Math.max(0, priority));

  // The state being replaced, read BEFORE the write so the entry can show the
  // transition rather than just the destination. `.catch`ed: a rem whose slot
  // does not resolve still gets its priority written, it just gets a history
  // entry with no "from" value.
  const before = recordHistory
    ? await rem.getPowerupProperty(powerupCode, prioritySlotCode).catch(() => null)
    : null;

  await rem.setPowerupProperty(powerupCode, prioritySlotCode, [newPriority.toString()]);
  // FORK (10297b3 sync): upstream's warm-start cache learns of a priority write from the
  // 'priorityChange' history entry below, which moves this Rem's `updatedAt` — on another
  // device too. That entry is skipped when the caller passes `recordHistory: false` or the
  // change is no change, and the Priority slot is a child Rem, so on this device the write
  // could leave no trace: mark the Rem dirty directly as well. A no-op while
  // FORK_FEATURES.warmStartCache is off.
  // (2026-12-31) Not stored from here: the change listener does that for the row, where it is needed. This can run in a popup
  // or in the Rems Table, and the mark they stored was one more undo step.
  markIncRemDirty(plugin, rem._id, { stored: false });

  if (recordHistory) {
    const parsed = parseInt(String(before ?? '').trim(), 10);
    const previousPriority = Number.isNaN(parsed) ? undefined : Math.min(100, Math.max(0, parsed));
    if (previousPriority !== newPriority) {
      // FORK (bb758b8 sync, upstream bug): the History slot is read AFTER the priority
      // write — the shortest window for a concurrent review to be lost — and through
      // a reader that tells "empty" from "unreadable". Upstream's `.catch(() => null)`
      // plus `Array.isArray(history) ? history : []` rewrote an unreadable slot as []
      // and WIPED the rem's history; an unreadable slot now skips the marker instead.
      const history = await readHistorySlot(rem);
      if (history === 'unreadable') {
        console.warn('[IncRem] History slot unreadable — priority change not recorded', rem._id);
      } else {
        await appendIncRemPriorityChange(rem, history, previousPriority, newPriority, options?.event ?? 'other');
      }
    }
  }

  try {
    await syncPriorityBand(plugin, rem);
  } catch (err) {
    console.error('[IncRem] band sync failed', err);
  }
}

/**
 * Appends a 'priorityChange' marker to an Incremental Rem's history.
 *
 * Writes the History slot DIRECTLY rather than going through
 * `updateSRSDataForRem`: that helper also rewrites the Next Rep Date slot and
 * raises the `plugin_updating_srs_data` guard, neither of which belongs to a
 * change that touches only the priority. What it does borrow from that helper
 * is the nextRepMs invariant — the LAST entry must carry the most recent
 * next-rep stamp, because `getIncrementalRemFromRem` falls back to it when the
 * Daily Doc reference does not round-trip. Appending an unstamped entry would
 * quietly strip that fallback, so the stamp is carried forward as `nextRepMs`
 * (FORK: not as `scheduled`, which is the write time).
 *
 * Coalesces on the same terms as the card-priority history: a second change
 * from the SAME gesture within PRIORITY_HISTORY_COALESCE_MS replaces the first
 * rather than appending, so holding Ctrl+Opt+↓ leaves one row showing the
 * priority it settled on — with `previousPriority` still pointing at where the
 * burst started, which is the number the user actually wants to see.
 *
 * Does NOT touch the session cache. Callers that need it refreshed already
 * re-read the rem and call updateIncrementalRemCache (that is how they pick up
 * the new priority); the ones that patch the cache in place instead — the batch
 * tools — leave its `history` a beat behind, which nothing reads for scheduling
 * or selection, and the history popups read the rem directly.
 *
 * Never throws: the priority write has already succeeded by the time this runs.
 */
async function appendIncRemPriorityChange(
  rem: PluginRem,
  history: IncrementalRep[],
  previousPriority: number | undefined,
  priority: number,
  event: PriorityChangeEvent
): Promise<void> {
  try {
    const last = history[history.length - 1];

    let lastStamp: number | undefined;
    for (let i = history.length - 1; i >= 0; i--) {
      if (typeof history[i]?.nextRepMs === 'number') {
        lastStamp = history[i].nextRepMs;
        break;
      }
    }

    const now = Date.now();

    // A priority chosen moments after the rem was made Incremental belongs IN
    // the creation marker, not beside it — the same rule the Priority & Interval
    // batch save applies when it folds a save into 'madeIncremental'. Without
    // this, the ordinary "make incremental → pick a priority" flow leaves a
    // default-priority marker followed by a phantom priority change.
    if (
      last?.eventType === 'madeIncremental' &&
      now - last.date <= PRIORITY_HISTORY_COALESCE_MS
    ) {
      const folded = [...history.slice(0, -1), { ...last, priority }];
      await rem.setPowerupProperty(powerupCode, repHistorySlotCode, [JSON.stringify(folded)]);
      return;
    }

    const coalesce =
      last?.eventType === 'priorityChange' &&
      last.priorityEvent === event &&
      now - last.date <= PRIORITY_HISTORY_COALESCE_MS;

    const entry: IncrementalRep = {
      date: now,
      // FORK (bb758b8 sync, upstream bug): `scheduled` is the write time. Upstream used
      // the carried nextRepMs stamp — a FUTURE date — which made every marker look like
      // an early review to the same-day / early-response logic. The stamp still travels
      // as nextRepMs below, which is the invariant that actually matters.
      scheduled: now,
      priority,
      // Keep the burst's ORIGINAL starting priority when collapsing into the
      // entry we are replacing.
      previousPriority: coalesce ? last.previousPriority ?? last.priority : previousPriority,
      eventType: 'priorityChange',
      priorityEvent: event,
      nextRepMs: lastStamp,
    };

    const newHistory = coalesce ? [...history.slice(0, -1), entry] : [...history, entry];

    await rem.setPowerupProperty(powerupCode, repHistorySlotCode, [JSON.stringify(newHistory)]);
  } catch (err) {
    console.error('[IncRem] failed to record a priority change in history', err);
  }
}

/**
 * FORK (bb758b8 sync): reads the raw History slot, distinguishing an EMPTY slot
 * (a valid empty history) from an UNREADABLE one (a failed read or unparsable
 * JSON). Never throws. setIncRemPriority uses it so a transient read failure can
 * never be rewritten as an empty history.
 */
async function readHistorySlot(rem: PluginRem): Promise<IncrementalRep[] | 'unreadable'> {
  try {
    const raw = await readHistoryText(rem, powerupCode, repHistorySlotCode); // FORK (2026-12-28)
    if (raw === '') return [];
    const parsed = tryParseJson(raw);
    return Array.isArray(parsed) ? (parsed as IncrementalRep[]) : 'unreadable';
  } catch {
    return 'unreadable';
  }
}

/**
 * FORK (2026-11-14): says which rem a review was just recorded for — for the queue widget's
 * repeat check and for the queue counter (consts: queueLeftAfterReviewKey). Never throws —
 * it must not stop the advance.
 */
async function markLeftAfterReview(plugin: RNPlugin, remId: string) {
  try {
    await plugin.storage.setSession(queueLeftAfterReviewKey, { remId, at: Date.now() });
  } catch (e) {
    console.error('[IncRem] could not mark the reviewed item', e);
  }
}

/**
 * FORK (2026-11-14): diagnostics only. An advance normally tears the calling widget down, so
 * nothing after it runs there; when this still runs and the queue is still on the same item
 * a while later, the advance did nothing (or RemNote showed the item again) — worth a line
 * in the queue's event record. Changes nothing.
 */
async function noteIfStillOnItem(plugin: RNPlugin, remId: string) {
  try {
    await sleep(2500);
    const [current, screen, lookback] = await Promise.all([
      plugin.storage.getSession<string>(currentIncRemKey),
      plugin.queue.getCurrentQueueScreenType(),
      plugin.queue.inLookbackMode(),
    ]);
    // Not in lookback mode: back on the item through Previous is not a failed advance.
    if (current === remId && screen === QueueItemType.Plugin && !lookback) {
      await recordQueueWidgetEvent(plugin, 'advance:still-on-item', remId);
    }
  } catch {}
}

/**
 * FORK (2026-12-28): after a save, the plugin's own list could not be written. No reason to call the save "not saved":
 * pressed again as told, a second one stood in the history. The next pass puts the list right (Deviation 22).
 */
const listNotWritten = (error: unknown) => console.warn('[IncRem] saved; the list could not be written', error);

/** FORK (2026-12-28): moves the queue on after a save. Refused, the item stays on the screen, but it is saved. */
async function moveOnAfterSave(plugin: RNPlugin, remId: string): Promise<void> {
  try {
    await plugin.queue.removeCurrentCardFromQueue();
  } catch (error) {
    console.error('[IncRem] saved, but RemNote did not move on', remId, error);
    await showNoticeSurely(plugin, {
      title: 'Saved',
      message: 'This item is saved, but RemNote did not move on. Go on with Next if the row says “Already reviewed”, else with Skip.',
      tone: 'info',
    });
    return;
  }
  void noteIfStillOnItem(plugin, remId); // FORK (2026-11-14)
}

/**
 * Persists the results of reviewing an incremental rem.
 *
 * Steps performed:
 * 1. Reads the session start time to calculate how long the review took (rounded seconds).
 * 2. Runs the scheduler to obtain the next repetition date plus a provisional history entry.
 * 3. Annotates that history entry with the measured review time and any manual overrides.
 * 4. Writes the updated next repetition reference + history back to the rem powerup slots.
 *
 * The session start time is intentionally left untouched so that other features (e.g. pdfUtils)
 * can still inspect it after this helper runs. Queue advancement is also left to the caller so
 * that different UI buttons can reuse this logic.
 *
 * @param plugin RNPlugin instance used for storage, queue, and rem updates.
 * @param incRem Incremental rem being reviewed; if undefined the function logs and returns null.
 * @param overrideOptions Allows UI gestures (drag-to-today/tomorrow) to force either the interval
 *                        stored in history or the exact next repetition timestamp.
 * @returns Next-spacing payload + final history array, or null when the rem could not be processed.
 */
export async function updateReviewRemData(
  plugin: RNPlugin,
  incRem: IncrementalRem | undefined,
  overrideOptions?: ReviewOverrideOptions,
  /**
   * Values read at the moment of the click, for a caller that runs later (the
   * tracker's review jobs): by then the queue has moved on, so the review start
   * key belongs to the next item and the lookback state may have changed.
   * `reviewTimeSeconds: null` means no start time was recorded.
   */
  captured?: {
    reviewTimeSeconds: number | null;
    inLookbackMode: boolean;
    /** Merged into the new entry's context, such as a hand-off to the Chrome Companion. */
    context?: IncrementalRep['context'];
  }
) {
  if (!incRem) {
    console.log("❌ [reviewRem] No incRem provided!");
    return null;
  }

  // 1. Calculate review time
  let reviewTimeSeconds: number | undefined;
  if (captured) {
    reviewTimeSeconds = captured.reviewTimeSeconds ?? undefined;
  } else {
    const startTime = await plugin.storage.getSession<number>(incremReviewStartTimeKey);
    reviewTimeSeconds = startTime ? dayjs().diff(dayjs(startTime), 'second') : undefined;
  }

  console.log(`🔍 [reviewRem] ID: ${incRem.remId}, duration: ${reviewTimeSeconds}`);

  const inLookbackMode = captured
    ? captured.inLookbackMode
    : !!(await plugin.queue.inLookbackMode());
  const nextSpacing = await getNextSpacingDateForRem(plugin, incRem.remId, inLookbackMode);
  if (!nextSpacing) {
    return null;
  }
  // FORK (2026-11-21): "weekdays" and "weekends" by the setting Weekend Days. (2026-12-28) Read before the note goes
  // into the entry below: a refusal after that lost the note.
  const weekend = await getIESetting(plugin, rotationWeekendId);

  const newHistory = [...nextSpacing.newHistory];
  const lastEntry = newHistory[newHistory.length - 1];
  if (lastEntry && reviewTimeSeconds !== undefined) {
    lastEntry.reviewTimeSeconds = reviewTimeSeconds;
  }

  // Stamp any pending user note (parked by the review-note inputs) and a
  // machine context snapshot (page/range/bookmark) onto the entry this review
  // just created — same pattern as the reviewTimeSeconds annotation above.
  if (lastEntry) {
    const rem = await plugin.rem.findOne(incRem.remId);
    if (rem) {
      await stampNoteAndContext(plugin, rem, lastEntry);
    }
    if (captured?.context) lastEntry.context = { ...lastEntry.context, ...captured.context };
  }

  // Apply manual overrides when provided (used by drag-to-next/today UX)
  if (overrideOptions?.overrideIntervalDays !== undefined && lastEntry) {
    lastEntry.interval = overrideOptions.overrideIntervalDays;
  }

  let nextRepDateToUse: number;
  if (overrideOptions?.overrideNextRepDate !== undefined) {
    nextRepDateToUse = overrideOptions.overrideNextRepDate;
  } else {
    // FORK: Rotation overrides the scheduler. 2026-11-14: read by lib/rotation.ts — an
    // interval counted from now ("5", "2 weeks"), or a calendar rule ("sunday", "1st",
    // "every 2 weeks on monday"), whose skipped weeks or months are counted from the date
    // the item was due on, so a late review keeps the rhythm. No rotation, or one that
    // cannot be read: the scheduler decides.
    const rotated = nextByRotation(incRem, weekend);
    if (rotated) {
      nextRepDateToUse = rotated.date;
      if (lastEntry) {
        lastEntry.interval = rotated.days;
      }
    } else {
      nextRepDateToUse = nextSpacing.newNextRepDate;
    }
  }

  // FORK (2026-08-14, bug-hunt #9): a failed write must not look like a review.
  // Returning null here is what stops callers patching the cache and advancing
  // the queue on an IncRem whose Rem never received the new date or history.
  const saved = await updateSRSDataForRem(plugin, incRem.remId, nextRepDateToUse, newHistory);
  if (!saved) {
    // FORK (2026-10-11, review): stampNoteAndContext consumed the parked review note into the
    // entry that was not saved. Park it again, or a retry would save the review without it
    // while the note box still shows it.
    if (lastEntry?.notes) await setPendingReviewNote(plugin, incRem.remId, lastEntry.notes);
    await sayNotSaved(plugin, 'This review could not be saved. The item stays due; please try again.');
    return null;
  }

  // FORK (2026-11-14): the review is saved — say so for the queue counter, which leaves a
  // reviewed rem out even when it stays due (Rotation 0). Not awaited: the mark is posted
  // before anything that can tear this frame down, and nothing here waits for it.
  void markLeftAfterReview(plugin, incRem.remId);

  // FORK (#41): return what was PERSISTED, not the pre-stamp array. The last
  // entry gains `nextRepMs` inside updateSRSDataForRem, and callers put this
  // straight into the session cache — returning `newHistory` left the cache and
  // the rem disagreeing about that field.
  // FORK: newInterval mirrors the persisted entry (rotation / overrides rewrite it).
  return {
    ...nextSpacing,
    newNextRepDate: nextRepDateToUse,
    newHistory: saved,
    newInterval: saved[saved.length - 1]?.interval ?? nextSpacing.newInterval,
  };
}

// Request that the Practiced Queues dashboard be restored in the right sidebar
// after we advance past this IncRem (the sidebar may have been taken over for
// editing — ExtractViewer auto-opens notes for rem items, and RemNote auto-
// focuses its own Summary pane for PDF/HTML).
//
// IMPORTANT: we must NOT call plugin.window.openWidgetInRightSidebar here. This
// runs in a widget sandbox (e.g. the answer buttons) that is destroyed the
// instant `removeCurrentCardFromQueue` advances the queue, so any window call
// after that hangs (observed: a 40s stall) or never runs. Instead we drop a
// short-lived timestamp flag *before* advancing (a fast session write that
// completes while the sandbox is alive); a persistent QueueLoadCard listener in
// register/events.ts consumes it and performs the actual refocus once the next
// card has loaded. Plain flashcard ratings never touch the sidebar.
//
// Queue entry (lib/queue_session.ts) routes through here too, for a different
// reason: see the stall note on the QueueLoadCard listener in register/events.ts.
// `source` is carried on the flag so that listener can pick a staleness window
// per caller.
export async function requestQueueDashboardRefocus(plugin: RNPlugin, source: string) {
  try {
    await plugin.storage.setSession(pendingQueueDashboardRefocusKey, {
      at: Date.now(),
      source,
    });
  } catch (e) {
    console.warn(`[QDASH] failed to set refocus flag from "${source}":`, e);
  }
}

export async function handleNextRepetitionClick(
  plugin: RNPlugin,
  incRem: IncrementalRem | undefined,
  // FORK (2026-12-23): `advanceQueue: false` records the review and stops there, as in
  // handleNextRepetitionManualOffset: Open and Ctrl+G open the Rem from the item itself
  // (../open_from_queue). Returns whether the review was saved.
  // (2026-12-26) `stillShown`: asked right before the advance; false when the queue has moved on while
  // the review was saved (Skip, RemNote's own →, another queue opened), so that the advance does not take
  // away an item nobody has seen.
  options?: { advanceQueue?: boolean; stillShown?: () => boolean }
): Promise<boolean> {
  if (!incRem) return false;

  try {
    await beginQueueActionSuppression(plugin); // FORK (2026-10-10): a lease — see operation_suppression

    // 1. Capture the exact new data calculated by the review
    // FORK (2026-12-28): a refused read is said as well. From the keyboard it ended in the console only.
    const reviewResult = await updateReviewRemData(plugin, incRem).catch(async (error) => {
      await sayNotSaved(plugin, 'This review could not be saved. The item stays due; please try again.', error);
      return null;
    });

    // FORK (2026-08-14, bug-hunt #9): null means nothing was written to the Rem.
    // Upstream fell through here and advanced anyway, so the IncRem left the queue
    // looking reviewed while its date and history were unchanged — due again next
    // session with no record of the repetition. Leave it in place instead;
    // updateReviewRemData has already toasted.
    if (!reviewResult) return false;

    // 2. Manually patch the object using the new data
    // FORK (10297b3 sync, review): the day, not the raw time. The Rem stores the Daily Document
    // of the next date, so a fresh read gives that day's midnight; the raw value (now + interval)
    // kept an item reviewed at 22:00 out of the queue until 22:00 on its due day for as long as
    // the plugin stayed running. Upstream fixed this in the job path it moved Next to
    // (reviewedEntry, ./review_jobs), which the fork's Reschedule and Dismiss already use.
    const updatedIncRem: IncrementalRem = {
      ...incRem,
      nextRepDate: dayjs(reviewResult.newNextRepDate).startOf('day').valueOf(),
      history: reviewResult.newHistory,
    };

    // 3. Update the cache with guaranteed fresh data
    await updateIncrementalRemCache(plugin as any, updatedIncRem).catch(listNotWritten);
    if (options?.advanceQueue === false) {
      await endOperationSuppression(plugin); // FORK (2026-12-23): before the caller opens the Rem
      return true;
    }

    // Keep the sleep to be safe
    await sleep(150);

    // Flag the refocus BEFORE advancing — removeCurrentCardFromQueue tears down
    // this widget sandbox, so the actual refocus is done by the persistent
    // QueueLoadCard listener in register/events.ts.
    await requestQueueDashboardRefocus(plugin, 'handleNextRepetitionClick');
    // FORK (2026-10-10): lift the suppression before the advance — it can tear this
    // sandbox down, and then the finally below never runs (operation_suppression).
    await endOperationSuppression(plugin);
    if (options?.stillShown?.() === false) return true; // FORK (2026-12-26)
    await markLeftAfterReview(plugin, incRem.remId); // FORK (2026-11-14)
    await moveOnAfterSave(plugin, incRem.remId);
    return true;
  } finally {
    await endOperationSuppression(plugin); // FORK (2026-12-28): never throws
  }
}

/**
 * Same as handleNextRepetitionClick but allows forcing the next repetition
 * to a specific day offset (e.g., Today or Tomorrow) for the drag gesture UX.
 */
export async function handleNextRepetitionManualOffset(
  plugin: RNPlugin,
  incRem: IncrementalRem | undefined,
  offsetDays: number,
  // FORK (2026-10-11, reproduced live): `advanceQueue: false` records the review and stops
  // there. The offset picker's "Open in …" needs that: advancing in here tore its widget down
  // before it could open the editor, so the editor never opened.
  options?: { advanceQueue?: boolean }
): Promise<boolean> {
  if (!incRem) {
    console.log('[handleNextRepetitionManualOffset] No incRem provided');
    return false;
  }

  try {
    await beginQueueActionSuppression(plugin); // FORK (2026-10-10): a lease — see operation_suppression

    const targetDay = dayjs().startOf('day').add(Math.max(offsetDays, 0), 'day').valueOf();

    // FORK (2026-10-11, review, reproduced live): record what a plain Next records. `scheduled`
    // is the due date this review answered — it was the new landing day, so the scheduler read
    // the review as answered early and dropped the one before it from its count
    // (removeResponsesBeforeEarlyResponses), shortening the next intervals. And the review time,
    // which picker reviews did not record at all. Lookback mode changes nothing here, as in
    // getNextSpacingDateForRem (scheduler.ts).
    const now = Date.now();
    const scheduled = incRem.nextRepDate;
    const daysEarlyOrLate = Math.round(((now - scheduled) / (1000 * 60 * 60 * 24)) * 10) / 10;
    const startTime = await plugin.storage.getSession<number>(incremReviewStartTimeKey);

    const manualEntry: IncrementalRep = {
      date: now,
      scheduled,
      wasEarly: now < scheduled,
      daysEarlyOrLate,
      ...(startTime ? { reviewTimeSeconds: dayjs(now).diff(dayjs(startTime), 'second') } : {}),
      interval: Math.max(offsetDays, 0),
      // FORK (#42): every other review writer records the priority at the time of
      // the rep; this one did not, so a user who reviews only via the offset
      // picker left nothing for the history-recovery tier to fall back on if the
      // priority slot ever became unreadable. priorityStampFor omits it when the
      // value is the unreadable placeholder (#13).
      ...priorityStampFor(incRem),
      // A one-off landing date chosen in the picker (1-999 days, weeks or months),
      // not a new rhythm for the item: the Multiplier scheduler keeps growing from
      // the interval the item had before (upstream's keepsInterval contract;
      // owner decision 2026-10-10).
      keepsInterval: true,
    };
    // Same note/context stamping as the regular review funnel.
    const remForStamp = await plugin.rem.findOne(incRem.remId);
    if (remForStamp) {
      await stampNoteAndContext(plugin, remForStamp, manualEntry);
    }

    // FORK (#43): append to the rem's CURRENT history, not to the in-memory
    // `incRem.history` — that array is Zod-parsed output, so any field the schema
    // does not know is already stripped from it, and writing it back would
    // persist the loss and clobber anything written since this object was built.
    // The regular Next path avoids this by re-reading inside getNextSpacingDateForRem.
    const freshHistory = await readRemHistory(plugin, incRem.remId);
    const newHistory = [...(freshHistory ?? incRem.history ?? []), manualEntry];

    // FORK (2026-08-14, bug-hunt #9): see updateReviewRemData — do not advance
    // past an item whose write failed.
    const saved = await updateSRSDataForRem(plugin, incRem.remId, targetDay, newHistory);
    if (!saved) {
      // FORK (2026-10-11, review): keep the review note — see updateReviewRemData.
      if (manualEntry.notes) await setPendingReviewNote(plugin, incRem.remId, manualEntry.notes);
      await sayNotSaved(plugin, 'This review could not be saved. The item stays due; please try again.');
      return false;
    }

    // MANUALLY CONSTRUCT THE UPDATED OBJECT
    const updatedIncRem: IncrementalRem = {
      ...incRem,
      nextRepDate: targetDay,
      // FORK (2026-10-11): `saved` — the history as written, its last entry stamped with
      // nextRepMs — like updateReviewRemData's callers (#41); `newHistory` lacks the stamp.
      history: saved,
    };

    await updateIncrementalRemCache(plugin as any, updatedIncRem).catch(listNotWritten);
    // FORK (2026-11-15, review): the review mark as soon as the review is saved, as in
    // updateReviewRemData — the picker's "Open in …" returns below and advances itself, and
    // its review was the only one left without a mark.
    void markLeftAfterReview(plugin, incRem.remId);

    if (options?.advanceQueue === false) {
      await endOperationSuppression(plugin); // FORK (2026-10-11): before the caller opens the Rem
      return true;
    }
    await requestQueueDashboardRefocus(plugin, 'handleNextRepetitionManualOffset');
    await endOperationSuppression(plugin); // FORK (2026-10-10): before the advance, see handleNextRepetitionClick
    await markLeftAfterReview(plugin, incRem.remId); // FORK (2026-11-14)
    await moveOnAfterSave(plugin, incRem.remId);
    return true;
  } finally {
    await endOperationSuppression(plugin); // FORK (2026-12-28): never throws
  }
}

/**
 * Reschedules an incremental rem to a future date without recording a review.
 * Used by the Skip + Saturday/Monday dropdown to defer an item without
 * affecting history, rep count, or review time statistics.
 */
export async function rescheduleWithoutReview(
  plugin: RNPlugin,
  incRem: IncrementalRem | undefined,
  offsetDays: number
) {
  if (!incRem) return;

  try {
    await beginQueueActionSuppression(plugin); // FORK (2026-10-10): a lease — see operation_suppression

    const targetDay = dayjs().startOf('day').add(Math.max(offsetDays, 0), 'day').valueOf();

    // FORK (2026-08-14, bug-hunt #9): same rule — a failed reschedule must leave
    // the item in the queue rather than silently consuming it.
    // FORK (#43): write the rem's CURRENT history, not the Zod-stripped in-memory copy.
    const freshHistory = await readRemHistory(plugin, incRem.remId);
    const base = [...(freshHistory ?? incRem.history ?? [])];
    // FORK (bb758b8 sync): the Multiplier scheduler grows the next interval from the
    // last entry's `interval`, and updateSRSDataForRem re-stamps that entry's
    // nextRepMs to the skip target. A legacy entry with no `interval` would then read
    // as the skip's length next time — pin the interval the item actually had, so a
    // skip never changes its rhythm.
    // (2026-12-30) So also with a Rotation that skips weeks or months: from the first date skipped (rhythmDate).
    const last = base[base.length - 1];
    if (last) {
      // (2026-12-31) Not a session added without a new date: it moved nothing, and the scheduler looks past it.
      const pinned = last.eventType !== 'externalRep' && typeof last.interval !== 'number' && typeof last.nextRepMs === 'number' && typeof last.date === 'number';
      base[base.length - 1] = {
        ...last,
        ...(pinned ? { interval: Math.max(1, Math.round((last.nextRepMs! - last.date) / MS_PER_DAY)) } : {}),
        skippedFrom: last.skippedFrom ?? incRem.nextRepDate,
      };
    }
    await plugin.storage.setSession(skippedAwayFromKey(incRem.remId), incRem.nextRepDate).catch(() => undefined); // FORK (2026-12-31)
    const saved = await updateSRSDataForRem(plugin, incRem.remId, targetDay, base);
    if (!saved) {
      await sayNotSaved(plugin, 'This item could not be rescheduled. It stays due; please try again.');
      return;
    }

    // FORK (#25): patch the cache from the values we just wrote instead of
    // re-reading the rem. reschedule.tsx documents why: a read straight after the
    // write can return stale data before the remote DB confirms it, leaving the
    // cache holding the OLD due date — so the item we just skipped still counts
    // as due for the rest of the session. The sibling Next path uses a sleep(150)
    // for the same hazard; constructing the entry needs neither.
    await updateIncrementalRemCache(plugin as any, {
      ...incRem,
      nextRepDate: targetDay,
      history: saved,
    }).catch(listNotWritten);

    await endOperationSuppression(plugin); // FORK (2026-10-10): before the advance, see handleNextRepetitionClick
    await moveOnAfterSave(plugin, incRem.remId);
  } finally {
    await endOperationSuppression(plugin); // FORK (2026-12-28): never throws
  }
}

/**
 * Constructs an IncrementalRem object from a PluginRem by reading and parsing its powerup properties.
 *
 * This function acts as a factory/constructor that:
 * 1. Reads the raw powerup data (next rep date, priority, history) from the rem
 * 2. Parses and validates the data
 * 3. Returns a structured IncrementalRem object
 *
 * @param plugin - RemNote plugin instance
 * @param r - The PluginRem to convert into an IncrementalRem
 * @returns The constructed IncrementalRem object, or null if the rem is not incremental or data is invalid
 */
export const getIncrementalRemFromRem = async (
  plugin: RNPlugin,
  r: PluginRem | undefined,
  opts?: {
    /** The Rem came from the powerup's taggedRem(), so it carries the powerup by
     *  definition: skip the hasPowerup round trip (one call per IncRem on a load). */
    knownTagged?: boolean;
  }
): Promise<IncrementalRem | null> => {
  if (!r) {
    return null;
  }

  // A rem is incremental iff it carries the Incremental powerup. Resolution failures
  // of the next-rep Daily Doc reference below must NOT make an incremental rem vanish
  // from the cache/list — that is exactly what made interval-0 (today-referenced)
  // rems disappear. We gate on the powerup and fall back to "due now" instead of
  // returning null; null is reserved for rems that genuinely aren't incremental.
  if (!opts?.knownTagged && !(await r.hasPowerup(powerupCode))) {
    return null;
  }

  // Resolves a Daily Document reference stored in a DATE slot back to a timestamp,
  // or undefined when the slot is empty or the reference can't be resolved.
  const resolveDailyDocSlot = async (slotCode: string): Promise<number | undefined> => {
    const richText = (await r.getPowerupPropertyAsRichText(
      powerupCode,
      slotCode
    )) as RichTextElementRemInterface[];
    const refId = richText?.[0]?._id;
    if (!refId) {
      return undefined;
    }
    const refDoc = await plugin.rem.findOne(refId);
    if (!refDoc) {
      return undefined;
    }
    const yyyymmdd = await refDoc.getPowerupProperty<BuiltInPowerupCodes.DailyDocument>(
      BuiltInPowerupCodes.DailyDocument,
      'Date'
    );
    if (!yyyymmdd) {
      return undefined;
    }
    return dayjs(yyyymmdd, 'YYYY-MM-DD').valueOf();
  };

  const resolvedNextRepDate = await resolveDailyDocSlot(nextRepDateSlotCode);

  // Read the original incremental date slot (Daily Document reference)
  let createdAt = await resolveDailyDocSlot(originalIncrementalDateSlotCode);

  const rawHistory = tryParseJson(await r.getPowerupProperty(powerupCode, repHistorySlotCode));

  // FORK (2026-08-14, bug-hunt #10): repair out-of-range priorities on READ.
  //
  // IncrementalRep bounds `priority` to 0-100, and a single entry outside it fails
  // IncrementalRem.safeParse below — which returns null, i.e. "not an Incremental
  // Rem" to every consumer. The rem then disappears from the cache, queue, counter
  // and distribution while still looking tagged in the editor, and no amount of
  // re-tagging fixes it because the bad entry is already persisted.
  //
  // Clamping (rather than dropping the entry) keeps the repetition itself — the
  // date, interval and review time are all still true; only the recorded priority
  // was impossible. Writing nothing back keeps this read-only: the slot is repaired
  // in memory for every consumer, and the next scheduling write persists the
  // corrected history naturally.
  const history = Array.isArray(rawHistory)
    ? rawHistory.map((entry: any) => {
        if (typeof entry?.priority !== 'number' || Number.isNaN(entry.priority)) return entry;
        const clamped = Math.min(100, Math.max(0, entry.priority));
        if (clamped === entry.priority) return entry;
        console.warn(
          '[getIncrementalRemFromRem] clamped out-of-range history priority',
          { remId: r._id, stored: entry.priority, used: clamped }
        );
        return { ...entry, priority: clamped };
      })
    : rawHistory;

  // Priority resolution. The slot is authoritative, but it is not always
  // readable: RemNote's storage/sync overhaul left some Rems with a Priority
  // property whose slot definition no longer resolves, so getPowerupProperty
  // returns nothing while the value is still sitting on the Rem.
  //
  // This used to fall straight through to a bare `let priority = 10`, which was
  // indistinguishable from a genuinely stored 10 — a Rem whose history proved a
  // priority of 17 displayed as P10 with nothing to say it was a guess. Worse,
  // that fabricated number was then stamped into the next history entry
  // (see scheduler.ts), turning a display glitch into permanent data.
  //
  // So: read the slot; failing that, recover the last priority the Rem itself
  // recorded in its history; and only if there is nothing to go on at all fall
  // back to a constant — flagged, never silent.
  const priorityRichText = await r.getPowerupPropertyAsRichText(powerupCode, prioritySlotCode);
  let priority: number | undefined;
  if (priorityRichText && priorityRichText.length > 0) {
    const priorityString = await plugin.richText.toString(priorityRichText);
    const parsedPriority = parseInt(priorityString, 10);
    if (!isNaN(parsedPriority)) {
      priority = parsedPriority;
    }
  }

  let prioritySource: IncrementalRem['prioritySource'] = 'slot';
  if (priority === undefined && Array.isArray(history)) {
    // Walk backwards to the most recent rep that recorded a priority.
    for (let i = history.length - 1; i >= 0; i--) {
      const recorded = history[i]?.priority;
      if (typeof recorded === 'number' && !isNaN(recorded)) {
        priority = recorded;
        prioritySource = 'history';
        break;
      }
    }
  }
  if (priority === undefined) {
    priority = UNREADABLE_PRIORITY_FALLBACK;
    prioritySource = 'fallback';
  }
  priority = Math.min(100, Math.max(0, priority));

  const rotationRichText = await r.getPowerupPropertyAsRichText(powerupCode, rotationSlotCode);
  let rotation: string | undefined;
  if (rotationRichText && rotationRichText.length > 0) {
    const rotationStr = (await plugin.richText.toString(rotationRichText)).trim();
    if (rotationStr) rotation = rotationStr;
  }

  // Fallback: derive createdAt from the 'madeIncremental' history marker when the
  // originalIncDate slot is empty/unresolvable. This repairs rems whose Daily Doc
  // reference failed to write (e.g. the concurrent getDailyDoc race in
  // initIncrementalRem) or resolve, and legacy rems created before the slot existed.
  // The marker's `date` is exactly when the rem was first made incremental, and we
  // store it as start-of-day to match the Daily-Doc-derived value.
  if (createdAt === undefined && Array.isArray(history)) {
    const madeMarker = history.find((h: any) => h?.eventType === 'madeIncremental');
    const fallbackDate =
      typeof madeMarker?.date === 'number'
        ? madeMarker.date
        : typeof history[0]?.date === 'number'
        ? history[0].date
        : undefined;
    if (fallbackDate !== undefined) {
      createdAt = dayjs(fallbackDate).startOf('day').valueOf();
    }
  }

  // Next-rep date resolution order:
  //  1. The Daily Doc reference — authoritative, so a manual edit of the date chip
  //     always wins (it only updates this reference, not the history stamp below).
  //  2. The nextRepMs stamped on the most-recent history entry — a reliable fallback
  //     for daily-doc rems whose 'Date' property doesn't round-trip (e.g. an interval-0
  //     reference to today's doc, the bug this resolves).
  //  3. Due now — legacy rems with neither, so the rem still surfaces instead of vanishing.
  let nextRepDate = resolvedNextRepDate;
  if (nextRepDate === undefined && Array.isArray(history) && history.length > 0) {
    const lastNextRepMs = history[history.length - 1]?.nextRepMs;
    if (typeof lastNextRepMs === 'number') {
      nextRepDate = lastNextRepMs;
    }
  }
  if (nextRepDate === undefined) {
    nextRepDate = dayjs().startOf('day').valueOf();
  }

  const rawData = {
    remId: r._id,
    nextRepDate,
    priority: priority,
    prioritySource,
    history,
    rotation,
    createdAt,
  };

  const parsed = IncrementalRem.safeParse(rawData);
  if (parsed.success) {
    return parsed.data;
  } else {
    console.error(
      'Failed to parse incremental rem info for Rem with id: ' +
      r._id +
      'with error: ',
      parsed.error
    );
    return null;
  }
};

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * FORK (2026-11-14): how a Rotation text is read lives in lib/rotation.ts — `parseRotation`,
 * `nextRotationDate`, `describeRotation` — and the review writer above, the Next / Open labels
 * (components/NextRepTime.tsx), the answer row's warning and the document chip all go through
 * it. `getRotationIntervalMs` / `getRotationIntervalDays`, which stood here, are gone.
 *
 * ⚠️ What `Rotation: 0` means (2026-08-14): each review sets the next date to today, which is
 * already due — so the rem is due again at once and STAYS due, in every future session, until
 * the rotation is changed. It is an "always in the queue" marker, not a one-off. Within one
 * queue session it does not come back: the session's seen list keeps it out.
 */
async function getInitialRotation(
  plugin: RNPlugin,
  rem: PluginRem
): Promise<string> {
  let currentParentId = rem.parent;
  // FORK (bb758b8 sync): the cycle/depth guard the other ancestor walks got in the
  // 2026-08-14 #12 fix — a cyclic parent chain must not hang Make-Incremental.
  const visited = new Set<string>();
  let depth = 0;
  while (currentParentId) {
    if (visited.has(currentParentId) || ++depth > 100) {
      console.warn('[getInitialRotation] ancestor walk stopped (cycle or depth > 100) from', rem._id);
      break;
    }
    visited.add(currentParentId);
    const parent = await plugin.rem.findOne(currentParentId);
    if (!parent) break;

    const hasIncPowerup = await parent.hasPowerup(powerupCode);
    if (hasIncPowerup) {
      const rotationRichText = await parent.getPowerupPropertyAsRichText(
        powerupCode,
        rotationSlotCode
      );
      if (rotationRichText && rotationRichText.length > 0) {
        const rotationStr = (await plugin.richText.toString(rotationRichText)).trim();
        if (rotationStr && rotationStr !== 'Default') {
          return rotationStr;
        }
      }
      break;
    }
    currentParentId = parent.parent;
  }
  return 'Default';
}

/**
 * Ensures the provided Rem is initialized as an Incremental Rem with defaults.
 *
 * @param plugin ReactRNPlugin used for settings/storage access.
 * @param rem PluginRem to initialize.
 * @returns Promise that resolves after the Rem is initialized or skipped if already incremental.
 */
/**
 * Registers a freshly-created IncRem in the known_pdf_rems_ / known_html_rems_
 * synced indexes (PART 2 of findAllRemsFor*). Used so the parent selector and
 * bookmark popup can discover this IncRem even before the session cache loads.
 *
 * Intentionally not on the critical path of initIncrementalRem — callers invoke
 * it fire-and-forget so opening a popup right after extraction isn't blocked by
 * getSources + per-source powerup probes.
 */
export async function registerInKnownHostIndexes(plugin: ReactRNPlugin, rem: PluginRem) {
  try {
    const sources = await rem.getSources();
    const allSources = [rem, ...sources];
    for (const candidate of allSources) {
      const isPdf = await candidate.hasPowerup(BuiltInPowerupCodes.UploadedFile);
      if (isPdf) {
        try {
          const url = await candidate.getPowerupProperty(BuiltInPowerupCodes.UploadedFile, 'URL');
          if (typeof url === 'string' && url.toLowerCase().endsWith('.pdf')) {
            await registerRemsAsPdfKnown(plugin as any, candidate._id, [rem._id]);
          }
        } catch {
          // Skip candidates where URL can't be read
        }
        continue;
      }
      if (await isHtmlSource(candidate)) {
        try {
          await registerRemsAsHtmlKnown(plugin as any, candidate._id, [rem._id]);
        } catch {
          // Skip candidates that fail registration
        }
      }
    }
  } catch (e) {
    console.error('[initIncrementalRem] Error registering in known host indexes:', e);
  }
}

/**
 * FORK (2026-10-11, owner request): the Daily Doc reference First Added should hold. A Rem
 * made incremental again after a dismissal brings its old history back (`dismissedHistory`
 * in initIncrementalRem); the day of its earliest dated entry is the day it was first added.
 * Any other Rem gets today. Never throws.
 *
 * Sessions added by hand ('externalRep', any past date) and reviews imported from a
 * flashcard ('importedRep') are not counted: neither says when the Rem became incremental.
 * Reproduced: a hand-added session dated 14 Aug set First Added to August 14th on a Rem
 * first made incremental on 11 Oct.
 */
export async function firstAddedReference( // FORK (2026-12-31): exported (bring_back.ts)
  plugin: ReactRNPlugin,
  history: IncrementalRep[] | undefined,
  todayRef: Awaited<ReturnType<typeof getDailyDocReferenceForDate>>
) {
  let earliest = Infinity;
  for (const entry of history ?? []) {
    // FORK (2026-12-07, review R2): + upstream's 'movedRep' (v1.0.255), which carries the date of
    // ANOTHER Rem's review whose time was moved here.
    if (entry?.eventType === 'externalRep' || entry?.eventType === 'importedRep' || entry?.eventType === 'movedRep') continue;
    const t = Number(entry?.date);
    if (Number.isFinite(t) && t > 0 && t < earliest) earliest = t;
  }
  if (!Number.isFinite(earliest) || earliest >= dayjs().startOf('day').valueOf()) return todayRef;
  try {
    return (await getDailyDocReferenceForDate(plugin, new Date(earliest))) || todayRef;
  } catch {
    return todayRef;
  }
}

export async function initIncrementalRem(plugin: ReactRNPlugin, rem: PluginRem, options?: {
  skipFlagManagement?: boolean,
  explicitParentId?: string,
  skipInitialCascade?: boolean,
  deferCacheUpdate?: boolean,
  /** The priority to start with, instead of the inherited one or the default. */
  priority?: number,
  /** The first repetition's date, instead of today + the Initial Interval (bulk imports spread them out). */
  nextRepDate?: Date,
  /**
   * False leaves the creation out of the Incremental history list: a bulk
   * import would flood it, and its parallel writes would race on the list.
   */
  recordCreation?: boolean,
  /** FORK (2026-12-23): the Rem carries the tag already and nothing else, see lib/hand_tagged.ts. */
  handTagged?: boolean,
  /** FORK (2026-12-23): the rotation to start with, instead of the inherited one or "Default". */
  rotation?: string,
}) {
  const isAlreadyIncremental = await rem.hasPowerup(powerupCode);

  if (!isAlreadyIncremental || options?.handTagged) {
    // Suppress GlobalRemChanged (skip if caller already holds the flag)
    if (!options?.skipFlagManagement) {
      await plugin.storage.setSession('plugin_operation_active', true);
    }

    let triggeredCascade = false;
    let tagged = false; // FORK (2026-12-26): the tag was put on here
    let written = false; // … and its properties stand: from here on nothing is taken back
    try {
      // Read any PDF reading state parked on the Dismissed powerup BEFORE that
      // powerup goes and takes the property with it. It is written back after
      // the Incremental powerup is attached — a property cannot be set for a
      // powerup the Rem does not yet carry.
      const carriedPdfState = await readRawPdfState(rem, dismissedPowerupCode);

      // Independent reads — run concurrently instead of serially. The dismissed-history
      // merge and the two settings lookups don't depend on one another.
      const [dismissed, initialIntervalSetting, defaultPrioritySetting] = await Promise.all([
        // Check for dismissed history to import (merge from previous learning sessions).
        // FORK (2026-12-26): its tag stays on until the history is written below.
        takeUpDismissedHistory(plugin, rem),
        // Per-type Initial Interval when one is set, else the general setting.
        getInitialIntervalForRem(plugin, rem),
        getIESetting(plugin, defaultPriorityId),
      ]);
      const dismissedHistory = dismissed.history;
      const hasExistingHistory = dismissedHistory.length > 0;
      const initialInterval = initialIntervalSetting || 0;
      const defaultPriority = Math.min(100, Math.max(0, defaultPrioritySetting || 10));

      const nextRepDate = options?.nextRepDate ?? new Date(addDays(Date.now(), initialInterval)); // FORK (2026-12-26): addDays
      const firstRepIsToday = dayjs(nextRepDate).isSame(dayjs(), 'day');

      // The inherited-priority walk runs in parallel with the next-rep daily-doc
      // lookup. The "today" reference, however, must NOT share a Promise.all with
      // the next-rep lookup: plugin.date.getDailyDoc auto-creates missing daily
      // docs, and firing two getDailyDoc calls concurrently can make one lose the
      // race and resolve to undefined (which silently skipped the originalIncDate
      // write, leaving createdAt unset). When the next-rep date is today
      // (initialInterval === 0) both references are identical, so we reuse dateRef
      // instead of doing a redundant — and racy — second lookup.
      // getInitialPriority gets explicitParentId to override stale SDK cache when
      // creating a new Rem and moving it.
      // FORK (2026-08-14, bug-hunt #10): belt and braces. getInitialPriority now
      // clamps too, but this value is written to the priority slot AND stamped into
      // the madeIncremental history marker, and an out-of-range stamp is
      // unrecoverable (it fails IncrementalRem.safeParse on every later read, so
      // getIncrementalRemFromRem returns null and the rem vanishes from the plugin
      // entirely). defaultPriority above has always been clamped; this was not.
      const [rawInitialPriority, dateRef] = await Promise.all([
        options?.priority !== undefined
          ? Math.min(100, Math.max(0, options.priority))
          // FORK (2026-12-30, owner request): a Rem that was dismissed gets the priority it had. It took that of the
          // nearest incremental ancestor or the default, and one dismissed at 100 came back among the first.
          : dismissed.kept.priority ?? getInitialPriority(plugin, rem, defaultPriority, options?.explicitParentId),
        getDailyDocReferenceForDate(plugin, nextRepDate),
      ]);
      // FORK (2026-12-26): thrown, not returned. Every caller went on as if the Rem had been made incremental,
      // and the filling-in of a Rem tagged by hand counted it as filled.
      if (!dateRef) throw new Error(`RemNote gave no daily document for ${dayjs(nextRepDate).format('MMMM D, YYYY')}.`);
      const initialPriority = Math.min(100, Math.max(0, rawInitialPriority));
      const todayRef =
        firstRepIsToday ? dateRef : await getDailyDocReferenceForDate(plugin, new Date());
      // FORK (2026-10-11, owner request, reproduced live): a Rem made incremental again keeps
      // the day it was first added (from its preserved history) instead of being reset to
      // today — see firstAddedReference. Awaited on its own, after todayRef, for the same
      // getDailyDoc race the comment above describes.
      const firstAddedRef = hasExistingHistory ? await firstAddedReference(plugin, dismissedHistory, todayRef) : todayRef;

      if (!isAlreadyIncremental) { // FORK (2026-12-23): handTagged
        await rem.addPowerup(powerupCode);
        tagged = true;
      }

      // Inherit Rotation from closest incremental ancestor, or default to "Default".
      // Resolved before the slot-write batch so the value is also in scope for the
      // constructed cache entry below.
      // FORK (2026-12-30, owner request): a Rem that was dismissed gets the Rotation it had, "Default" included.
      const initialRotation = options?.rotation ?? dismissed.kept.rotation ?? (await getInitialRotation(plugin, rem));

      // Create 'madeIncremental' marker to indicate the start of a new learning session
      // This is used by the scheduler to count only reps since this marker
      const madeIncrementalMarker = {
        date: Date.now(),
        scheduled: Date.now(),
        eventType: 'madeIncremental' as const,
        priority: Number(initialPriority), // Record priority at time of creation
        // Interval used at creation (the Initial Interval setting, or whatever the
        // priority popup folds in over it). Display/diagnostic only — no scheduling
        // code reads `interval` off a history entry — but it keeps the Opt+X marker
        // as informative as the Opt+Shift+X one.
        interval: options?.nextRepDate
          ? Math.max(0, dayjs(nextRepDate).startOf('day').diff(dayjs().startOf('day'), 'day'))
          : initialInterval,
        // Reliable fallback for the next-rep date when this rem's Daily Doc reference
        // can't be resolved on read (covers rems made incremental without a reschedule,
        // e.g. the plain "make incremental" command, especially with initialInterval 0).
        nextRepMs: nextRepDate.getTime(),
      };

      // Build history: dismissed history (if any) + madeIncremental marker
      const historyWithMarker = [
        ...dismissedHistory,
        madeIncrementalMarker,
      ];

      // Slot writes target distinct slots and are independent once the powerup is
      // attached — batch them instead of awaiting one at a time.
      const slotWrites: Promise<unknown>[] = [
        rem.setPowerupProperty(powerupCode, nextRepDateSlotCode, dateRef),
        rem.setPowerupProperty(powerupCode, prioritySlotCode, [initialPriority.toString()]),
        rem.setPowerupProperty(powerupCode, repHistorySlotCode, [JSON.stringify(historyWithMarker)]),
      ];
      // Set originalIncrementalDate only if no dismissed history (truly new Incremental Rem)
      if (!hasExistingHistory && todayRef) {
        slotWrites.push(
          rem.setPowerupProperty(powerupCode, originalIncrementalDateSlotCode, todayRef)
        );
      }
      // First Added: todayRef for a new Rem (reused rather than a second, racy
      // getDailyDocReferenceForDate call — see the todayRef comment above); for a Rem made
      // incremental again, the day of its earliest history entry (firstAddedRef, 2026-10-11).
      // First Added records when this Rem was first made incremental in this KB, not the
      // start of a new learning session.
      if (firstAddedRef) {
        slotWrites.push(rem.setPowerupProperty(powerupCode, firstAddedSlotCode, firstAddedRef));
      }
      slotWrites.push(
        rem.setPowerupProperty(powerupCode, rotationSlotCode, [initialRotation])
      );
      // Restore the reading state carried over from a previous dismissal, so a
      // Rem revived with Opt+X resumes at the page it was left on.
      if (carriedPdfState) {
        slotWrites.push(writeRawPdfState(rem, powerupCode, carriedPdfState));
      }

      // FORK (2026-12-26): all of them to their end, so that nothing lands after the clean-up in the catch below.
      for (const write of await Promise.allSettled(slotWrites)) if (write.status === 'rejected') throw write.reason;
      written = true;
      await dismissed.letGo(); // FORK (2026-12-26): the old history stands in its new place

      // Band sync for the initial priority. Deliberately NOT routed through
      // setIncRemPriority: the priority slot write above belongs in the parallel
      // batch, and pulling it out to serialise a helper call would undo that.
      // Kept awaited rather than fire-and-forget because the priority popup that
      // follows also syncs on save — a detached sync could resolve after that save
      // and reinstate the band for the pre-save priority. isBandEligible short-circuits
      // on a fresh extract (its only tag is the Incremental powerup), so the cost
      // to the optimised create path is a getTagRems + one isPowerup, not the ten
      // hasPowerup reads a full sync would cost.
      try {
        await syncPriorityBand(plugin, rem);
      } catch (err) {
        console.error('[IncRem] initial band sync failed', err);
      }

      if (!hasExistingHistory && options?.recordCreation !== false) {
        // Record creation event in incremental history (fire and forget)
        addCreationToIncrementalHistory(plugin, rem._id).catch(console.error);
      }

      // Build the cache entry directly from the values we just wrote rather than
      // reading them all back via getIncrementalRemFromRem (~6-8 extra serial SDK
      // round-trips on the critical path before the priority popup can open).
      // nextRepDate/createdAt are stored as the start-of-day timestamp to match
      // exactly what getIncrementalRemFromRem resolves from the Daily Doc references.
      const constructedIncRem = {
        remId: rem._id,
        nextRepDate: dayjs(nextRepDate).startOf('day').valueOf(),
        priority: initialPriority,
        history: historyWithMarker,
        rotation: initialRotation,
        createdAt: !hasExistingHistory ? dayjs().startOf('day').valueOf() : undefined,
      };
      const parsedIncRem = IncrementalRem.safeParse(constructedIncRem);
      if (!parsedIncRem.success) {
        console.error('[initIncrementalRem] Failed to construct IncRem cache entry:', parsedIncRem.error);
        return;
      }

      // The in-session IncRem cache write can cost ~750ms (serializing the whole
      // collection). When the caller defers its tail to the tracker (Create-IncRem →
      // priority popup flow), skip it here — the deferred tail re-adds this rem to the
      // cache in the persistent index widget, off the popup's critical path.
      if (!options?.deferCacheUpdate) {
        // FORK (2026-12-28): thrown on, this took the finished extract away again without a word (lib/extract.ts).
        await updateIncrementalRemCache(plugin, parsedIncRem.data).catch(listNotWritten);
      }

      // Register in the known_pdf_rems_ / known_html_rems_ synced indexes so
      // the parent selector and bookmark popup can discover this IncRem
      // (PART 2 of findAllRemsFor*), even when the session cache
      // (allIncrementalRemKey) is not yet loaded (e.g., WebBrowser / Light Mode).
      //
      // This only matters for OTHER popups opened later, so it runs fire-and-forget:
      // keeping it off the critical path lets the caller (e.g. the priority popup)
      // open without waiting on getSources + per-source powerup probes.
      void registerInKnownHostIndexes(plugin, rem);

      // The targeted updateIncrementalRemCache call above already inserts the new
      // IncRem into the in-session cache, so no global reload trigger is needed.
      if (!options?.skipInitialCascade) {
        plugin.storage.setSession('pendingInheritanceCascade', rem._id).catch(console.error);
        triggeredCascade = true;
      }
    } catch (error) {
      // FORK (2026-12-26): RemNote refused a call. Said here, once for every way in (none of the callers says
      // it), and thrown on. The Rem is left as it was: the tag put on above goes again, and an old history is
      // still on its Dismissed tag. One tagged by hand keeps its tag, and its caller reports it.
      console.error('[initIncrementalRem] failed', rem._id, written ? 'after it was written' : 'not made incremental', error);
      if (tagged && !written) await rem.removePowerup(powerupCode).catch(() => undefined);
      if (!written && !options?.handTagged) {
        const name = (await plugin.richText.toString(rem.text ?? []).catch(() => '')).trim().slice(0, 60);
        await sayNotSaved(plugin, `“${name || rem._id}” could not be made incremental. Please try again.`, error);
      }
      throw error;
    } finally {
      // Only clear the flag if no cascade was triggered.
      // If cascade IS pending, leave the flag up — the cascade tracker will clear it.
      // (Matches the correct pattern from batch_priority.tsx)
      if (!options?.skipFlagManagement && !triggeredCascade) {
        await endOperationSuppression(plugin); // FORK (2026-12-28): never throws
      }
    }
  }
}

/**
 * Gets the current Incremental Rem from session storage.
 *
 * @param plugin - RemNote plugin instance
 * @returns The current PluginRem, or undefined if not found or not set
 */
export const getCurrentIncrementalRem = async (plugin: RNPlugin) => {
  const remId = await plugin.storage.getSession<string>(currentIncRemKey);
  const rem = await plugin.rem.findOne(remId);
  return rem;
};

import { addToIncrementalHistory, addCreationToIncrementalHistory } from '../history_utils';

/** FORK (2026-12-31): the item this frame noted last. Each item of the queue has a frame of its own, but for Another's. */
let lastNotedAsShown: string | undefined;

/**
 * Sets the current Incremental Rem in session storage.
 *
 * @param plugin - RemNote plugin instance
 * @param remId - The rem ID to set as current, or undefined to clear
 */
export const setCurrentIncrementalRem = async (plugin: RNPlugin, remId: string | undefined) => {
  // FORK (2026-12-31, reproduced live): once for each item shown, not whenever the queue draws it anew. That happens at every
  // change of its text, and the list is synced storage, an undo step for RemNote: after a word typed in ✎ Edit the first two
  // Cmd+Z did nothing, and there was no redo.
  if (remId && remId !== lastNotedAsShown) {
    // Fire and forget history update
    addToIncrementalHistory(plugin, remId).catch(console.error);
  }
  if (remId) lastNotedAsShown = remId;
  return await plugin.storage.setSession(currentIncRemKey, remId);
};

export * from './types';
export * from './cache';
export * from './action_items';
