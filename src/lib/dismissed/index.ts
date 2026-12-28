import { RNPlugin, PluginRem } from '@remnote/plugin-sdk';
import {
    allIncrementalRemKey, // FORK (2026-12-26)
    pendingIncRemTransferTailKey, // FORK (2026-12-26)
    powerupCode,
    dismissedPowerupCode,
    dismissedHistorySlotCode,
    dismissedDateSlotCode,
    repHistorySlotCode, // FORK (2026-12-28)
} from '../consts';
import { transferPdfState } from '../pdf_state';
import { entryCountsForStats, IncrementalRep } from '../incremental_rem/types'; // FORK (2026-12-26): the first
import { tryParseJson, getDailyDocReferenceForDate } from '../utils';
import { readHistoryText } from '../history_slot'; // FORK (2026-12-28)
import { setPendingReviewNote, stampNoteAndContext } from '../history_notes'; // FORK (2026-12-26): the first

/**
 * Check if a Rem has the dismissed powerup.
 */
export async function hasDismissedHistory(plugin: RNPlugin, rem: PluginRem): Promise<boolean> {
    return await rem.hasPowerup(dismissedPowerupCode);
}

/**
 * Get dismissed history and date from a Rem.
 * 
 * @returns Object with history array and dismissedDate, or null if no dismissed powerup
 */
export async function getDismissedHistoryFromRem(
    plugin: RNPlugin,
    rem: PluginRem
): Promise<{ history: IncrementalRep[]; dismissedDate: number | null; unreadable: boolean; damaged: string } | null> {
    const hasPowerup = await rem.hasPowerup(dismissedPowerupCode);
    if (!hasPowerup) {
        return null;
    }

    const historyRaw = await readHistoryText(rem, dismissedPowerupCode, dismissedHistorySlotCode); // FORK (2026-12-28)
    const parsed = tryParseJson(historyRaw);
    const history: IncrementalRep[] = Array.isArray(parsed) ? parsed : [];
    // FORK (2026-12-26): a text that is no history. Taken for "none", it went with its tag. (2026-12-28) Nothing is not
    // "none" either, since the tag is put on together with a history: it stays on until one has been read from it.
    const unreadable = !Array.isArray(parsed);
    const damaged = unreadable ? historyRaw : '';

    // Get dismissed date - we need to parse it from the DATE property reference
    const dismissedDateRef = await rem.getPowerupProperty(dismissedPowerupCode, dismissedDateSlotCode);
    let dismissedDate: number | null = null;

    // The DATE property stores a reference to a daily doc, we need to extract the timestamp
    // For now, we'll store it as a JSON number in the slot content
    if (dismissedDateRef && typeof dismissedDateRef === 'number') {
        dismissedDate = dismissedDateRef;
    }

    return { history, dismissedDate, unreadable, damaged };
}

/** FORK (2026-12-26): what tells two history entries apart. */
const entryKey = (entry: IncrementalRep) => `${entry?.date}|${entry?.eventType ?? ''}`;

/** FORK (2026-12-28): a dismissal pressed again within this time, because its tag could not be taken off, is the same one. */
const SAME_DISMISSAL_MS = 10 * 60_000;

/**
 * FORK (2026-12-28): whether `history` was kept by a dismissal a moment ago that got as far as the Dismissed tag. The
 * notice then asks to try again, and the sitting stood in the history twice, with two marks of a dismissal.
 */
function keptMomentsAgo(kept: IncrementalRep[], history: IncrementalRep[]): boolean {
    const mark = kept[kept.length - 1];
    if (mark?.eventType !== 'dismissed' || Date.now() - mark.date > SAME_DISMISSAL_MS) return false;
    const known = new Set(kept.map(entryKey));
    // All that may be new is the review that ends with this very press.
    return history.every((entry, i) => known.has(entryKey(entry)) ||
        (i === history.length - 1 && (entry.eventType ?? 'rep') === 'rep' && entry.date > mark.date));
}

/**
 * Transfer history from an Incremental Rem to the dismissed powerup.
 * This adds the dismissed powerup and stores the history + dismissed date.
 * A 'dismissed' marker is added to the history to indicate the end of the learning session.
 * 
 * @param plugin RNPlugin instance
 * @param rem The Rem to add dismissed powerup to
 * @param history The history array to store
 * @param note Optional user-supplied reason for the dismissal, stored on the marker
 */
export async function transferToDismissed(
    plugin: RNPlugin,
    rem: PluginRem,
    history: IncrementalRep[],
    note?: string
): Promise<void> {
    // FORK (2026-12-28): the slot as it stands now, and what the caller adds to it. The caller read it a moment ago, and
    // the tag goes next, and the slot with it: an entry written meanwhile was lost, and had RemNote answered that
    // reading with nothing, every review.
    const inSlot = tryParseJson(await rem.getPowerupProperty(powerupCode, repHistorySlotCode).catch(() => undefined));
    if (Array.isArray(inSlot)) {
        const have = new Set((inSlot as IncrementalRep[]).map(entryKey));
        history = [...inSlot, ...(history ?? []).filter((entry) => !have.has(entryKey(entry)))];
    }
    if (!history || history.length === 0) {
        return;
    }
    const before = await getDismissedHistoryFromRem(plugin, rem);
    if (before && keptMomentsAgo(before.history, history)) return;

    // Create 'dismissed' marker to indicate the end of this learning session
    const dismissedMarker: IncrementalRep = {
        date: Date.now(),
        scheduled: Date.now(),
        eventType: 'dismissed',
    };

    // Attach the dismissal reason (explicit param, or a parked pending note) plus a
    // reading-state snapshot (page/range/bookmark) — records how far the user got
    // before dropping this rem, and survives even if the synced-storage keys are lost.
    await stampNoteAndContext(plugin, rem, dismissedMarker, note);

    // Add the dismissed marker to the history
    const historyWithMarker = [...history, dismissedMarker];

    // FORK (2026-12-26): stampNoteAndContext has moved the note typed on the item into the marker. When RemNote
    // refuses one of the writes below, it is parked again: the caller says that nothing was saved, and the next
    // try would be without it.
    try {
        await writeDismissedHistory(plugin, rem, historyWithMarker, before);
    } catch (error) {
        if (dismissedMarker.notes) await setPendingReviewNote(plugin, rem._id, dismissedMarker.notes);
        throw error;
    }

    // Carry the PDF reading state (page, range, page history, active PDF) from
    // the Incremental powerup to the Dismissed one. This must run AFTER the
    // Dismissed powerup exists — you cannot set a property for a powerup the Rem
    // does not have — and BEFORE the caller removes the Incremental powerup,
    // which would take the source property with it. Both powerups declare the
    // same slot with the same shape, so this is a string copy.
    //
    // A Rem dismissed with no history returns early above and never gains the
    // Dismissed powerup, so its reading state is not preserved either. That
    // matches how history itself behaves: nothing was recorded, nothing is kept.
    try {
        await transferPdfState(rem, powerupCode, dismissedPowerupCode);
    } catch (err) {
        console.warn('[Dismissed] Could not carry PDF reading state across', err);
    }
}

/** FORK (2026-12-26): the writes of transferToDismissed. */
async function writeDismissedHistory(
    plugin: RNPlugin,
    rem: PluginRem,
    historyWithMarker: IncrementalRep[],
    /** What the Dismissed tag holds; null without the tag. */
    existing: Awaited<ReturnType<typeof getDismissedHistoryFromRem>>
): Promise<void> {
    if (existing) {
        // Merge histories: existing dismissed + new history with marker
        // FORK (2026-12-26): once each. A Dismiss that failed half-way and is pressed again, or an old
        // history whose tag could not be taken off, brings here what is there already.
        const known = new Set(existing.history.map(entryKey));
        // FORK (2026-12-28): a text that is no history is not written over: it goes into the note of the new mark.
        if (existing.damaged) {
            const mark = historyWithMarker[historyWithMarker.length - 1];
            mark.notes = [mark.notes, `The history kept here could not be read. Its text: ${existing.damaged}`].filter(Boolean).join('\n');
        }
        const mergedHistory = [...existing.history, ...historyWithMarker.filter((e) => !known.has(entryKey(e)))];
        await rem.setPowerupProperty(dismissedPowerupCode, dismissedHistorySlotCode, [JSON.stringify(mergedHistory)]);
    } else {
        // Add dismissed powerup with history
        await rem.addPowerup(dismissedPowerupCode);
        // FORK (2026-12-28): refused, the new tag goes again: empty, it made the Rem one with both tags.
        await rem
            .setPowerupProperty(dismissedPowerupCode, dismissedHistorySlotCode, [JSON.stringify(historyWithMarker)])
            .catch(async (error) => {
                await rem.removePowerup(dismissedPowerupCode).catch(() => undefined);
                throw error;
            });

        // Set dismissed date using daily doc reference
        // FORK (2026-12-26): not worth stopping for; the history above has the day in its last entry.
        try {
            const dateRef = await getDailyDocReferenceForDate(plugin, new Date());
            if (dateRef) await rem.setPowerupProperty(dismissedPowerupCode, dismissedDateSlotCode, dateRef);
        } catch (error) {
            console.warn('[Dismissed] could not write the date of the dismissal', rem._id, error);
        }
    }
}

/**
 * FORK (2026-12-26, in place of upstream's mergeHistoryFromDismissed): the history a Rem kept from before it
 * was dismissed, for making it incremental again.
 *
 * Upstream took the Dismissed tag off first, and RemNote takes the history with the tag: the only copy was
 * then in memory. A missing daily document or one refused write later, all its reviews were gone, without a
 * word. So the tag stays, and `letGo` takes it off: call it once the history stands in the Incremental slots.
 * A history that cannot be read stays where it is. (An upstream call of the old name fails `tsc`, on purpose.)
 */
export async function takeUpDismissedHistory(
    plugin: RNPlugin,
    rem: PluginRem
): Promise<{ history: IncrementalRep[]; letGo: () => Promise<void> }> {
    const dismissed = await getDismissedHistoryFromRem(plugin, rem);
    if (!dismissed) return { history: [], letGo: async () => {} };
    if (dismissed.unreadable) {
        console.error('[Dismissed] no history can be read from this Rem; its Dismissed tag stays on', rem._id);
    }
    return {
        history: dismissed.history,
        letGo: async () => {
            if (dismissed.unreadable) return;
            // Should it fail, both tags are on the Rem and its next dismissal keeps each entry once.
            await rem.removePowerup(dismissedPowerupCode).catch((error) =>
                console.warn('[Dismissed] could not take the Dismissed tag off', rem._id, error)
            );
            console.log(`[Dismissed] ${dismissed.history.length} history entries taken over`);
        },
    };
}

/**
 * FORK (2026-12-26): a Rem has lost its Incremental tag by hand, and the change listener (register/events.ts),
 * which moves its history to the Dismissed tag, was standing down for a job of the plugin. RemNote took the
 * properties with the tag, so the plugin's list holds the last copy: it is moved here, before the entry goes.
 * (2026-12-28) Also for a Rem that has both tags, which that listener passed over: `seen` is what it had noted.
 *
 * The plugin's own ways of taking the tag off leave nothing to do: they put the Dismissed tag on first, or drop
 * the entry before the listener wakes up. A transfer to another Rem does the latter a moment late, from a job
 * of its own.
 */
export async function keepHistoryOfUntagged(plugin: RNPlugin, rem: PluginRem, seen: IncrementalRep[] = []): Promise<void> {
    const transfers =
        (await plugin.storage.getSession<{ sourceId: string }[]>(pendingIncRemTransferTailKey)) || [];
    if (transfers.some((job) => job.sourceId === rem._id)) return;
    const all = (await plugin.storage.getSession<{ remId: string; history?: IncrementalRep[] }[]>(allIncrementalRemKey)) || [];
    const listed = all.find((entry) => entry.remId === rem._id)?.history ?? [];
    const history = listed.length > 0 ? listed : seen;
    if (history.length === 0) return;
    const kept = await getDismissedHistoryFromRem(plugin, rem);
    if (kept) {
        const known = new Set(kept.history.map(entryKey));
        if (!history.some((entry) => entryCountsForStats(entry) && !known.has(entryKey(entry)))) return;
    }
    await transferToDismissed(plugin, rem, history);
    console.log('[Dismissed] the tag was taken off by hand; its history is kept', rem._id, history.length);
}
