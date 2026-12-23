// Resolves which rems a priority command should act on.
//
// Extracted from the near-identical blocks that `set-priority` (Opt+P) and
// `set-priority-light` (Ctrl+Opt+P) used to carry inline. Those blocks read
// `sel.remIds[0]` in the queue branch and fell back to `focus.getFocusedRem()`
// in the editor branch, so a multi-row selection collapsed to one rem — and in
// a table, where nothing is "focused" while rows are checkbox-selected, it
// collapsed to none at all ("No Rem found to set priority").
//
// Uses getEffectiveSelection() so the Omnibar (Cmd+/) path keeps working, and
// returns every selected rem so callers can open their popup in batch mode.
// Mirrors how createExtract() resolves targets for Opt+X / Opt+Shift+X.

import { RNPlugin, ReactRNPlugin, SelectionType } from '@remnote/plugin-sdk';
import { powerupCode, prioritySlotCode } from './consts';
import { settledIncRemOnQueueScreen } from './queue_item_on_screen'; // FORK (2026-12-23, R-029)
import { selectionInQueue } from './queue_text_selection'; // FORK (2026-12-23)
import { CARD_PRIORITY_CODE, getCardPriorityValue } from './card_priority';
import { getEffectiveSelectionWithSource } from './editor_selection';
import { getQueueVisibleCard } from './queue_visible_card';
import { isQueueUrl } from './open_in_window';
import { FORK_FEATURES } from './fork_gates'; // FORK (Deviation 13)

export type PriorityTargets = {
  remIds: string[];
  /** Where the targets came from — useful for logging and popup context. */
  source: 'queue' | 'selection' | 'focus' | 'none';
};

/** How many rems a batch popup will inspect before giving up on exact counts. */
export const BATCH_SCAN_CAP = 300;

export type BatchTargetScan = {
  /** Targets carrying the Incremental powerup — the Inc slider applies to these. */
  incCount: number;
  /** Targets with cards or the CardPriority powerup — the Card slider applies to these. */
  cardCount: number;
  /** Targets that are neither, and which a batch edit deliberately skips. */
  skippedCount: number;
  total: number;
  /** True when `total` exceeded BATCH_SCAN_CAP, so the counts are of the sample. */
  capped: boolean;
  /**
   * Mean current priority across the targets carrying each dimension, used to
   * seed the sliders. Without these the popup seeded from rem #1 alone, so
   * selecting a card first showed the IncRem slider at the default (50) rather
   * than anything to do with the IncRems being edited. Null when no target has
   * that dimension or none of them has a value set.
   */
  incSeed: number | null;
  cardSeed: number | null;
  /**
   * Spread of the current values behind each seed, so the popup can say the
   * targets disagree rather than presenting an average as if it were everyone's
   * value. `mixed` is false when every valued target already shares one number.
   */
  incSpread: PrioritySpread | null;
  cardSpread: PrioritySpread | null;
};

export type PrioritySpread = {
  min: number;
  max: number;
  mixed: boolean;
};

function mean(values: number[]): number | null {
  if (!values.length) return null;
  return Math.round(values.reduce((a, b) => a + b, 0) / values.length);
}

function spread(values: number[]): PrioritySpread | null {
  if (!values.length) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  return { min, max, mixed: min !== max };
}

// Classifies a batch selection so the popup can show the Inc section when ANY
// target is an IncRem and the Card section when ANY target has cards — rather
// than mirroring whatever the first rem happens to be, which silently dropped
// one dimension on mixed selections. The routing itself lives in tracker.ts;
// this only decides what the user is offered, and reports the counts.
export async function scanBatchTargets(
  plugin: RNPlugin,
  remIds: string[]
): Promise<BatchTargetScan> {
  const sample = remIds.slice(0, BATCH_SCAN_CAP);
  let incCount = 0;
  let cardCount = 0;
  let skippedCount = 0;
  const incValues: number[] = [];
  const cardValues: number[] = [];

  for (const remId of sample) {
    const rem = await plugin.rem.findOne(remId);
    if (!rem) {
      skippedCount++;
      continue;
    }
    const [isInc, hasCardPowerup] = await Promise.all([
      rem.hasPowerup(powerupCode),
      rem.hasPowerup(CARD_PRIORITY_CODE),
    ]);
    const isCard = hasCardPowerup || (await rem.getCards()).length > 0;

    if (isInc) {
      incCount++;
      const raw = await rem.getPowerupProperty(powerupCode, prioritySlotCode);
      const value = raw ? parseInt(raw, 10) : NaN;
      if (!isNaN(value)) incValues.push(value);
    }

    if (isCard) {
      cardCount++;
      // Resolved value (own or inherited) — the number the badges show, which
      // is what the user is averaging in their head when they select rows.
      const value = await getCardPriorityValue(plugin as any, rem);
      if (typeof value === 'number' && !isNaN(value)) cardValues.push(value);
    }

    if (!isInc && !isCard) skippedCount++;
  }

  return {
    incCount,
    cardCount,
    skippedCount,
    total: remIds.length,
    capped: remIds.length > BATCH_SCAN_CAP,
    incSeed: mean(incValues),
    cardSeed: mean(cardValues),
    incSpread: spread(incValues),
    cardSpread: spread(cardValues),
  };
}

// FORK (2026-12-23, R-029). With the card-priority surface off (Deviation 13) only an Incremental Rem
// has a priority. On anything else — a flashcard in the queue, above all — Opt+P opened a popup with
// nothing in it but "Save & Close", and Ctrl+Opt+P one that stayed on "Redirecting...".
export const NO_PRIORITY_HERE_MESSAGE =
  'Not an Incremental Rem, so it has no priority to set. Opt+X makes it incremental.';

/** Whether a priority popup would have anything to offer for these Rems. */
export async function havePriorityToSet(plugin: RNPlugin, remIds: string[]): Promise<boolean> {
  if (FORK_FEATURES.cardSurface) return true;
  for (const remId of remIds) {
    if (await (await plugin.rem.findOne(remId))?.hasPowerup(powerupCode)) return true;
  }
  return false;
}

export async function resolvePriorityTargets(
  plugin: ReactRNPlugin
): Promise<PriorityTargets> {
  const url = await plugin.window.getURL();
  const { selection: sel, source: selectionSource } = await getEffectiveSelectionWithSource(plugin);
  const selType = sel?.type;

  const selectedRemIds: string[] =
    selType === SelectionType.Rem && sel && 'remIds' in sel
      ? (sel as any).remIds ?? []
      : selType === SelectionType.Text && sel && 'remId' in sel
      ? [(sel as any).remId]
      : [];

  // Queue: the visible card wins unless the user explicitly selected something
  // else. Same precedence the two commands had before, just factored out.
  // isQueueUrl, not '/flashcards': Learn New runs on /need_to_learn/….
  if (isQueueUrl(url)) {
    // Cluster-aware: the sibling on screen, not the cluster's anchor card.
    const currentQueueItem = await getQueueVisibleCard(plugin);
    // FORK (2026-12-23, R-029, reproduced live): the Incremental Rem on screen. The session key alone
    // still names the last one shown on RemNote's finished screen, where Opt+P opened its priority.
    const queueRemId = currentQueueItem?.remId ?? (await settledIncRemOnQueueScreen(plugin));

    // Only a LIVE selection may outrank the card on screen, as in
    // resolveQueueCommandTarget. The Omnibar cache outlives the previewer: edit a
    // Rem there, close it, press Opt+P within 20 s, and the cached Rem used to win
    // over the card, so the popup wrote to a Rem nobody was looking at.
    // FORK (2026-12-23): nor may a cursor that a click in the queue's view left behind
    // (queue_text_selection.ts), which the live selection still reports.
    const notMeant =
      selectionSource === 'cache' ||
      (selType === SelectionType.Text && !(await selectionInQueue(plugin)));
    const liveSelType = notMeant ? undefined : selType;
    const liveRemIds = notMeant ? [] : selectedRemIds;

    const selectionTargetsQueueItem =
      !liveSelType ||
      (!!queueRemId && liveRemIds.length <= 1 && liveRemIds[0] === queueRemId);

    if (selectionTargetsQueueItem) {
      return queueRemId
        ? { remIds: [queueRemId], source: 'queue' }
        : { remIds: [], source: 'none' };
    }
    if (liveRemIds.length) {
      // Names the source so a popup opening on the wrong Rem can be traced to a
      // live selection or to getSelectedRem.
      console.log(
        `[PriorityTargets] ${selectionSource} selection outranks the queue item ${queueRemId ?? '(none)'}`
      );
      return { remIds: liveRemIds, source: 'selection' };
    }
  }

  // Editor. A checkbox/multi-row selection surfaces here as SelectionType.Rem
  // with several ids — including table rows, which is the case this exists for.
  if (selectedRemIds.length) {
    return { remIds: selectedRemIds, source: 'selection' };
  }

  const focusedRem = await plugin.focus.getFocusedRem();
  return focusedRem
    ? { remIds: [focusedRem._id], source: 'focus' }
    : { remIds: [], source: 'none' };
}
