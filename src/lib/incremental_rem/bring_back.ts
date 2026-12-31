// lib/incremental_rem/bring_back.ts
// FORK-ONLY (2026-12-31, owner request). A dismissal by mistake, taken back from the card that the queue shows for such an
// item (components/DismissedItem.tsx). In the queue Cmd+Z is RemNote's "back to the previous card" and undoes nothing.
//
// As if nothing had happened: the tag, the day it was due, priority, Rotation and First Added, the history without the two
// entries of that press, and the note typed for it back in its box. Opt+X on a dismissed Rem is another thing: that is a new
// start, with a new date and an entry of its own (initIncrementalRem).
//
// What stood on the tag is remembered by the dismissal (dismissed/index.ts). After a restart, or for a dismissal made on
// another device, it is worked out from the history, which the Dismissed tag has.
//
// For the hidden frame alone, as a review job (review_jobs.ts): all writes are one step for RemNote's undo.

import { PluginRem, RNPlugin } from '@remnote/plugin-sdk';
import {
  dismissedPowerupCode, firstAddedSlotCode, nextRepDateSlotCode, originalIncrementalDateSlotCode, pdfStateSlotCode, powerupCode,
  prioritySlotCode, repHistorySlotCode, rotationSlotCode,
} from '../consts';
import { dismissalUndone, getDismissedHistoryFromRem, IncrementalSlots, propertiesKept, slotsBeforeDismissal } from '../dismissed';
import { getPendingReviewNote, setPendingReviewNote } from '../history_notes';
import { takeDismissalOffIncrementalHistory } from '../history_utils';
import { asOneUndoStep } from '../one_undo_step';
import { readRawPdfState } from '../pdf_state';
import { untilAnswered } from '../track';
import { getDailyDocReferenceForDate } from '../utils';
import { firstAddedReference, getIncrementalRemFromRem } from './index';
import { IncrementalRem, IncrementalRep } from './types';

/** A kept history without its last dismissal: the mark, and the review that ended with it ('rep' is written for that alone). */
export function withoutLastDismissal(kept: IncrementalRep[]): {
  history: IncrementalRep[];
  mark?: IncrementalRep;
  review?: IncrementalRep;
} {
  let at = kept.length - 1;
  while (at >= 0 && kept[at]?.eventType !== 'dismissed') at--;
  if (at < 0) return { history: kept };
  const review = kept[at - 1]?.eventType === 'rep' ? kept[at - 1] : undefined;
  return { history: kept.filter((_, i) => i !== at && !(review && i === at - 1)), mark: kept[at], review };
}

/** What stood on the Incremental tag, as far as the history tells. */
async function slotsFromHistory(plugin: RNPlugin, rem: PluginRem, kept: IncrementalRep[]): Promise<IncrementalSlots> {
  const { history, review } = withoutLastDismissal(kept);
  const { priority, rotation } = propertiesKept(kept);
  // The review says when it was due, the newest entry before it where that had put it. Neither: due now.
  const due = new Date(review?.scheduled ?? history[history.length - 1]?.nextRepMs ?? Date.now());
  // One after the other: of two questions for a missing daily document at the same moment one can go unanswered.
  const date = await getDailyDocReferenceForDate(plugin, due);
  if (!date) throw new Error('RemNote gave no daily document for its date.');
  const today = await getDailyDocReferenceForDate(plugin, new Date());
  const added = await firstAddedReference(plugin as any, history, today);
  const pdfState = await readRawPdfState(rem, dismissedPowerupCode).catch(() => null);
  return {
    [nextRepDateSlotCode]: date,
    ...(priority === undefined ? {} : { [prioritySlotCode]: [String(priority)] }),
    ...(rotation === undefined ? {} : { [rotationSlotCode]: [rotation] }),
    ...(added ? { [firstAddedSlotCode]: added } : {}),
    // As for a new Rem: one that was dismissed and revived before has none (initIncrementalRem).
    ...(added && !history.some((entry) => entry?.eventType === 'dismissed') ? { [originalIncrementalDateSlotCode]: added } : {}),
    ...(pdfState ? { [pdfStateSlotCode]: [pdfState] } : {}),
  };
}

/**
 * Brings a dismissed Rem back and returns its entry for the plugin's list, or null when it is incremental already.
 * Throws when it cannot be done: the Rem is then dismissed as before.
 */
export async function bringBackDismissed(plugin: RNPlugin, rem: PluginRem): Promise<IncrementalRem | null> {
  if (await rem.hasPowerup(powerupCode)) return null;
  const kept = await getDismissedHistoryFromRem(plugin, rem);
  if (!kept) throw new Error('This Rem is not dismissed any more.');
  if (kept.unreadable) throw new Error('The history of this Rem could not be read.');
  const { history, mark } = withoutLastDismissal(kept.history);
  const slots = slotsBeforeDismissal(rem._id, mark?.date) ?? (await slotsFromHistory(plugin, rem, kept.history));

  let tagged = false;
  try {
    await asOneUndoStep(plugin, async () => {
      await rem.addPowerup(powerupCode);
      tagged = true;
      const writes = await Promise.allSettled([
        rem.setPowerupProperty(powerupCode, repHistorySlotCode, [JSON.stringify(history)]),
        ...Object.entries(slots).map(([slot, text]) => rem.setPowerupProperty(powerupCode, slot, text)),
      ]);
      for (const write of writes) if (write.status === 'rejected') throw write.reason;
      await untilAnswered('taking the Dismissed tag off', () => rem.removePowerup(dismissedPowerupCode), { tries: 2 });
      await takeDismissalOffIncrementalHistory(plugin, rem._id).catch((error) =>
        console.warn('[BringBack] brought back; the sidebar list could not be written', rem._id, error)
      );
    });
  } catch (error) {
    // Half a Rem with both tags is no good to anyone. The Dismissed tag, with all of it, goes last.
    if (tagged && (await rem.hasPowerup(dismissedPowerupCode).catch(() => false))) {
      await rem.removePowerup(powerupCode).catch(() => undefined);
    }
    throw error;
  }

  dismissalUndone(rem._id);
  if (mark?.notes && !(await getPendingReviewNote(plugin, rem._id).catch(() => mark.notes))) {
    await setPendingReviewNote(plugin, rem._id, mark.notes).catch(() => undefined);
  }
  return getIncrementalRemFromRem(plugin, rem);
}
