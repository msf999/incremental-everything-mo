import { RNPlugin, PluginRem, RichTextInterface } from '@remnote/plugin-sdk'; // FORK (2026-12-31): RichTextInterface
import {
    allIncrementalRemKey, // FORK (2026-12-26)
    pendingIncRemTransferTailKey, // FORK (2026-12-26)
    powerupCode,
    dismissedPowerupCode,
    dismissedHistorySlotCode,
    dismissedDateSlotCode,
    prioritySlotCode, // FORK (2026-12-30)
    repHistorySlotCode, // FORK (2026-12-28)
    rotationSlotCode, // FORK (2026-12-30)
    // FORK (2026-12-31)
    firstAddedSlotCode, nextRepDateSlotCode, originalIncrementalDateSlotCode, pdfStateSlotCode, schedulerSlotCode,
} from '../consts';
import { transferPdfState } from '../pdf_state';
import { entryCountsForStats, IncrementalRem, IncrementalRep } from '../incremental_rem/types'; // FORK (2026-12-26): the first; (2026-12-30) the second
import { tryParseJson, getDailyDocReferenceForDate, sleep } from '../utils'; // FORK (2026-12-30): sleep
import { readHistoryText } from '../history_slot'; // FORK (2026-12-28)
import { isKnownIncRemId } from '../incremental_rem/cache'; // FORK (2026-12-30)
import { untilAnswered } from '../track'; // FORK (2026-12-30)
import { getPendingReviewNote, setPendingReviewNote, stampNoteAndContext } from '../history_notes'; // FORK (2026-12-31, 2026-12-26): the first two
import { asOneUndoStep } from '../one_undo_step'; // FORK (2026-12-31)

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
    // All that may be new is the review that ends with this very press: it is written as a 'rep'. One by Next or by the
    // date picker has no type at all, and is a review of its own (2026-12-30: taken for the press's, it was lost).
    return history.every((entry, i) => known.has(entryKey(entry)) ||
        (i === history.length - 1 && entry.eventType === 'rep' && entry.date > mark.date));
}

/** FORK (2026-12-30, owner request): what a dismissed Rem goes back to when it is made incremental again. */
export interface KeptProperties {
    rotation?: string;
    priority?: number;
}

/** Whether the last dismissal in `kept` was made with what the Rem has now. What could not be read counts as the same. */
function sameProperties(kept: IncrementalRep[], has: KeptProperties): boolean {
    const mark = [...kept].reverse().find((entry) => entry?.eventType === 'dismissed');
    return (has.rotation ?? mark?.rotation) === mark?.rotation && (has.priority ?? mark?.priority) === mark?.priority;
}

/** Its history has gone to another Rem (Transfer Incremental Data to Parent), and the rest of that is not done yet. */
async function isBeingTransferred(plugin: RNPlugin, remId: string): Promise<boolean> {
    const transfers = (await plugin.storage.getSession<{ sourceId: string }[]>(pendingIncRemTransferTailKey)) || [];
    return transfers.some((job) => job.sourceId === remId);
}

/** A Rem made incremental this long ago, and nothing since: Opt+X by mistake, when its tag goes again. */
const JUST_MADE_MS = 10 * 60_000;

/** For this long a history that was moved to the Dismissed tag can still be had when an undo has taken that move back. */
const UNTAGGED_KEPT_MS = 24 * 60 * 60_000;
const untaggedKey = (remId: string) => `untagged-by-hand-${remId}`;

/**
 * FORK (2026-12-31, reproduced live): what stood on a Rem whose tag was taken off by hand. The listener moves it to the
 * Dismissed tag, a step of its own for RemNote's undo: whoever takes back that step alone has a Rem without either tag, off
 * the plugin's list as well, and Opt+X made a new one of it, without a review. Undo does not touch session storage.
 */
export async function rememberUntagged(plugin: RNPlugin, entry: IncrementalRem): Promise<void> {
    await plugin.storage.setSession(untaggedKey(entry.remId), { at: Date.now(), entry }).catch(() => undefined);
}

async function untaggedMomentsAgo(plugin: RNPlugin, remId: string): Promise<IncrementalRem | undefined> {
    const kept = await plugin.storage.getSession<{ at: number; entry: IncrementalRem }>(untaggedKey(remId)).catch(() => undefined);
    return kept && Date.now() - kept.at < UNTAGGED_KEPT_MS ? kept.entry : undefined;
}

/**
 * FORK (2026-12-31): the last dismissal of each Rem, for one that is taken back with Cmd+Z. The note typed for it goes back into
 * its box (session storage, which an undo does not touch). And when redo brings the dismissal back, all of it is there again:
 * the tag gone from the Rem looked like one taken off by hand, and a second dismissal was written.
 * In memory: dismissals and the listener for undone ones run in one frame.
 */
const lastDismissal = new Map<string, { at: number; note?: string; undone?: boolean; slots?: IncrementalSlots }>();

/** FORK (2026-12-31): what stands on the Incremental tag, its history aside, as RemNote keeps it. */
export type IncrementalSlots = Record<string, RichTextInterface>;

async function incrementalSlotsNow(rem: PluginRem): Promise<IncrementalSlots> {
    const slots = [
        nextRepDateSlotCode, prioritySlotCode, rotationSlotCode, firstAddedSlotCode, originalIncrementalDateSlotCode, schedulerSlotCode,
        pdfStateSlotCode,
    ];
    const texts = await Promise.all(slots.map((slot) => rem.getPowerupPropertyAsRichText(powerupCode, slot).catch(() => undefined)));
    return Object.fromEntries(slots.flatMap((slot, i) => (texts[i]?.length ? [[slot, texts[i]!]] : [])));
}

/** What stood there before the dismissal made at `at`, when it was made in this session (incremental_rem/bring_back.ts). */
export function slotsBeforeDismissal(remId: string, at: number | undefined): IncrementalSlots | undefined {
    const last = lastDismissal.get(remId);
    return last && last.at === at && last.slots?.[nextRepDateSlotCode] ? last.slots : undefined;
}

/** An undo has taken the last dismissal of this Rem back. Returns the note that was typed for it. */
export function dismissalUndone(remId: string): string | undefined {
    const last = lastDismissal.get(remId);
    if (last) last.undone = true;
    return last?.note;
}

/** The plugin's own copy of a Rem: the last there is once its tag was taken off by hand, and the properties with it. */
async function listedCopy(plugin: RNPlugin, remId: string): Promise<IncrementalRem | undefined> {
    const all = (await plugin.storage.getSession<IncrementalRem[]>(allIncrementalRemKey)) || [];
    return all.find((entry) => entry.remId === remId);
}

/**
 * FORK (2026-12-30): the Rotation and the priority a Rem has now, for the mark of its dismissal. RemNote takes both
 * away with the tag. What cannot be read is left out: it is no reason to stop a dismissal.
 */
async function propertiesNow(plugin: RNPlugin, rem: PluginRem, listed?: IncrementalRem): Promise<KeptProperties> {
    try {
        // (2026-12-30) Asked again when refused, like the two texts: without the answer nothing at all was kept.
        const tagged = () => untilAnswered('whether the tag is on', async () => rem.hasPowerup(powerupCode), { tries: 3 });
        if (!listed && !(await tagged())) listed = await listedCopy(plugin, rem._id);
        if (listed) {
            return {
                ...(listed.rotation?.trim() ? { rotation: listed.rotation.trim() } : {}),
                ...(listed.prioritySource === 'fallback' ? {} : { priority: listed.priority }),
            };
        }
        // An empty answer is asked for once more, as for a history (lib/history_slot.ts), and so is a refused one.
        const words = async (slot: string) => {
            const read = async () => {
                const text = await rem.getPowerupPropertyAsRichText(powerupCode, slot);
                return text?.length ? (await plugin.richText.toString(text)).trim() : '';
            };
            return (await read().catch(() => '')) || sleep(100).then(read).catch(() => '');
        };
        const [rotation, number] = await Promise.all([words(rotationSlotCode), words(prioritySlotCode)]);
        const priority = parseInt(number, 10);
        return {
            ...(rotation ? { rotation } : {}),
            ...(Number.isNaN(priority) ? {} : { priority: Math.min(100, Math.max(0, priority)) }),
        };
    } catch (error) {
        console.warn('[Dismissed] could not read the Rotation and the priority to keep', rem._id, error);
        return {};
    }
}

/**
 * FORK (2026-12-30): what a kept history says the Rem had when it was dismissed. The Rotation is on the mark of the
 * last dismissal alone: one that carries none (an older version made it, or there was none) must not bring back the
 * Rotation from the time before. The priority is the last one recorded, as for a Rem whose priority cannot be read.
 */
export function propertiesKept(history: IncrementalRep[]): KeptProperties {
    const newestFirst = [...history].reverse();
    const rotation = newestFirst.find((entry) => entry?.eventType === 'dismissed')?.rotation;
    const priority = newestFirst.find((entry) => typeof entry?.priority === 'number' && Number.isFinite(entry.priority))?.priority;
    return {
        ...(typeof rotation === 'string' && rotation.trim() ? { rotation: rotation.trim() } : {}),
        ...(priority === undefined ? {} : { priority: Math.min(100, Math.max(0, priority)) }),
    };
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
 * @param listed FORK (2026-12-30): the plugin's copy of a Rem whose tag is gone already, where the caller has it
 * @param step FORK (2026-12-31): carries out the writes, with what the caller has to write in the same undo step. Everything
 *   is read before it: what is typed while the step is open belongs to it, and one Cmd+Z took those letters as well.
 *   Called once in any case, also when there is nothing to keep.
 */
export async function transferToDismissed(
    plugin: RNPlugin,
    rem: PluginRem,
    history: IncrementalRep[],
    note?: string,
    listed?: IncrementalRem,
    step: (writes: () => Promise<void>) => Promise<void> = (writes) => writes()
): Promise<void> {
    // FORK (2026-12-28): the slot as it stands now, and what the caller adds to it. The caller read it a moment ago, and
    // the tag goes next, and the slot with it: an entry written meanwhile was lost, and had RemNote answered that
    // reading with nothing, every review.
    const inSlot = tryParseJson(await rem.getPowerupProperty(powerupCode, repHistorySlotCode).catch(() => undefined));
    if (Array.isArray(inSlot)) {
        const have = new Set((inSlot as IncrementalRep[]).map(entryKey));
        history = [...inSlot, ...(history ?? []).filter((entry) => !have.has(entryKey(entry)))];
    }
    // FORK (2026-12-30, owner request): the Rotation and the priority go with it, to come back with the Rem. So one that
    // was never reviewed has something to keep as well: upstream stops at an empty history.
    // (2026-12-31, reproduced live) What the Incremental tag no longer says is taken from the Dismissed one, when both are on:
    // Opt+X on a dismissed Rem, taken back half-way, has lost its Rotation again, and the new mark had none.
    const before = await getDismissedHistoryFromRem(plugin, rem);
    const has = { ...(before ? propertiesKept(before.history) : {}), ...(await propertiesNow(plugin, rem, listed)) };
    if (!history?.length && has.rotation === undefined && has.priority === undefined) return step(async () => {});
    history = history ?? [];
    // (2026-12-30) Not the same dismissal when the Rem has got another Rotation or priority since.
    if (before && keptMomentsAgo(before.history, history) && sameProperties(before.history, has)) return step(async () => {});

    // Create 'dismissed' marker to indicate the end of this learning session
    const dismissedMarker: IncrementalRep = {
        date: Date.now(),
        scheduled: Date.now(),
        eventType: 'dismissed',
        ...has, // FORK (2026-12-30)
    };

    // Attach the dismissal reason (explicit param, or a parked pending note) plus a
    // reading-state snapshot (page/range/bookmark) — records how far the user got
    // before dropping this rem, and survives even if the synced-storage keys are lost.
    await stampNoteAndContext(plugin, rem, dismissedMarker, note);
    const typed = dismissedMarker.notes; // FORK (2026-12-31)

    const slots = await incrementalSlotsNow(rem); // FORK (2026-12-31)

    // Add the dismissed marker to the history
    const historyWithMarker = [...history, dismissedMarker];
    // FORK (2026-12-31): the day, for the Dismissed date. Asked for here, since RemNote makes the page when there is none.
    const today = before ? undefined : await getDailyDocReferenceForDate(plugin, new Date()).catch((error) => {
        console.warn('[Dismissed] no page for the day of the dismissal', rem._id, error);
        return undefined;
    });

    // FORK (2026-12-26): stampNoteAndContext has moved the note typed on the item into the marker. When RemNote
    // refuses one of the writes below, it is parked again: the caller says that nothing was saved, and the next
    // try would be without it.
    let written = false; // (2026-12-31) what the caller adds to the step can fail after it: then the note stands on the mark
    try {
        await step(async () => {
            await writeDismissedHistory(plugin, rem, historyWithMarker, before, today);
            await carryPdfState(rem);
            written = true;
        });
    } catch (error) {
        if (!written && dismissedMarker.notes) await setPendingReviewNote(plugin, rem._id, dismissedMarker.notes);
        throw error;
    }
    lastDismissal.set(rem._id, { at: dismissedMarker.date, note: typed, slots }); // FORK (2026-12-31)
}

async function carryPdfState(rem: PluginRem): Promise<void> {
    // Carry the PDF reading state (page, range, page history, active PDF) from
    // the Incremental powerup to the Dismissed one. This must run AFTER the
    // Dismissed powerup exists — you cannot set a property for a powerup the Rem
    // does not have — and BEFORE the caller removes the Incremental powerup,
    // which would take the source property with it. Both powerups declare the
    // same slot with the same shape, so this is a string copy.
    //
    // A Rem of which nothing is known returns early above and never gains the
    // Dismissed powerup, so its reading state is not preserved either.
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
    existing: Awaited<ReturnType<typeof getDismissedHistoryFromRem>>,
    today: Awaited<ReturnType<typeof getDailyDocReferenceForDate>>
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
        // (2026-12-31) Of an entry that stands in both, the one handed over: the Repetition History corrects the Incremental
        // tag's, and its note was the old one again after the dismissal.
        const given = new Map(historyWithMarker.map((e) => [entryKey(e), e]));
        const mergedHistory = [
            ...existing.history.map((e) => given.get(entryKey(e)) ?? e),
            ...historyWithMarker.filter((e) => !known.has(entryKey(e))),
        ];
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
            if (today) await rem.setPowerupProperty(dismissedPowerupCode, dismissedDateSlotCode, today);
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
 *
 * (2026-12-30, reproduced live) A tag taken off by hand less than a second ago: the change listener moves the history to
 * the Dismissed tag once the edit has settled, and until then it stands in the plugin's list alone. Opt+X in that second
 * made a new Rem of it and wrote over the list: its reviews, its priority and its Rotation were gone.
 * (2026-12-31, reproduced live) And one moved there by the listener, when an undo has taken that move back: see
 * `rememberUntagged`. Half-way back the Dismissed tag is there still, and empty.
 */
export async function takeUpDismissedHistory(
    plugin: RNPlugin,
    rem: PluginRem
): Promise<{ history: IncrementalRep[]; kept: KeptProperties; letGo: () => Promise<void> }> {
    const dismissed = await getDismissedHistoryFromRem(plugin, rem);
    const takeOff = () =>
        rem.removePowerup(dismissedPowerupCode).catch((error) =>
            console.warn('[Dismissed] could not take the Dismissed tag off', rem._id, error)
        );
    const isEmpty = !!dismissed?.unreadable && !dismissed.damaged;
    const untagged = !dismissed || isEmpty ? await untaggedMomentsAgo(plugin, rem._id) : undefined;
    if (untagged) {
        return {
            history: untagged.history ?? [],
            kept: await propertiesNow(plugin, rem, untagged),
            // The copy stays: this can be taken back as well.
            letGo: async () => {
                if (dismissed && (await rem.hasPowerup(powerupCode).catch(() => false))) await takeOff();
            },
        };
    }
    if (!dismissed) {
        const listed = isKnownIncRemId(rem._id) && !(await isBeingTransferred(plugin, rem._id)) ? await listedCopy(plugin, rem._id) : undefined;
        return { history: listed?.history ?? [], kept: listed ? await propertiesNow(plugin, rem, listed) : {}, letGo: async () => {} };
    }
    if (dismissed.unreadable) {
        console.error('[Dismissed] no history can be read from this Rem; its Dismissed tag stays on', rem._id);
    }
    return {
        history: dismissed.history,
        kept: propertiesKept(dismissed.history), // FORK (2026-12-30)
        letGo: async () => {
            if (dismissed.unreadable) return;
            // (2026-12-30) The history stands on the Incremental tag. Has a dismissal taken that off again meanwhile,
            // this is the only copy.
            if (!(await rem.hasPowerup(powerupCode).catch(() => false))) return;
            // Should it fail, both tags are on the Rem and its next dismissal keeps each entry once.
            await takeOff();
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
 *
 * (2026-12-31) For every tag taken off by hand, and by the index frame alone: the writes are one step for RemNote's undo
 * (../one_undo_step.ts). As six steps the first presses of Cmd+Z showed nothing and took the history away again.
 * `entry`: the plugin's copy of the Rem, where the caller has it. Asked for a second time and refused, the mark had neither
 * Rotation nor priority.
 */
export async function keepHistoryOfUntagged(
    plugin: RNPlugin,
    rem: PluginRem,
    seen: IncrementalRep[] = [],
    entry?: IncrementalRem
): Promise<void> {
    if (await isBeingTransferred(plugin, rem._id)) return;
    const listed = entry ?? (await listedCopy(plugin, rem._id));
    const history = listed?.history?.length ? listed.history : seen;
    if (history.length === 0) return;
    const kept = await getDismissedHistoryFromRem(plugin, rem);
    // (2026-12-31) A dismissal that was taken back, and is there again by redo, with all it had.
    const redone = lastDismissal.get(rem._id);
    if (redone?.undone && kept?.history[kept.history.length - 1]?.date === redone.at) {
        // The note is on the mark again.
        if (redone.note && (await getPendingReviewNote(plugin, rem._id)) === redone.note) await setPendingReviewNote(plugin, rem._id, null);
        return;
    }
    // (2026-12-31, reproduced live) Opt+X taken back with Cmd+Z: the Rem is what it was, and there is nothing of it to keep. It
    // got a Dismissed tag, or a second dismissal in its history. (What it was given at the start may be another Rotation than
    // the mark's. One chosen in these minutes is not kept: it leaves no entry.)
    const last = history[history.length - 1];
    const justMade = last.eventType === 'madeIncremental' && Date.now() - last.date < JUST_MADE_MS;
    if (justMade && history.length === 1) return;
    if (kept) {
        // (2026-12-30, reproduced live) Not reviews alone: a reschedule with its reason, a date from the Rems Table or a new
        // priority since that dismissal went with the tag, without a word. (2026-12-31) A Rotation leaves no entry: it is
        // looked at itself, now that the list hears of one typed into its row. "Made incremental" is nothing new.
        const known = new Set(kept.history.map(entryKey));
        const dismissedAt = Math.max(0, ...kept.history.filter((e) => e?.eventType === 'dismissed').map((e) => e.date));
        const isNew = (e: IncrementalRep) =>
            !known.has(entryKey(e)) && (entryCountsForStats(e) || (e.date > dismissedAt && e.eventType !== 'madeIncremental'));
        if (!history.some(isNew) && (justMade || sameProperties(kept.history, listed ? await propertiesNow(plugin, rem, listed) : {}))) return;
    }
    if (listed) await rememberUntagged(plugin, { ...listed, history });
    await transferToDismissed(plugin, rem, history, undefined, listed, (writes) => asOneUndoStep(plugin, writes));
    console.log('[Dismissed] the tag was taken off by hand; its history is kept', rem._id, history.length);
}
