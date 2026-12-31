import { clearSelectionCache } from '../lib/editor_selection';
import { registerQueueTurnTracking } from '../lib/queue_turn';
import { registerQueueItemTracking } from '../lib/queue_item_on_screen'; // FORK (2026-12-23, R-029)
import { registerQueueWordsTracking } from '../lib/queue_text_selection'; // FORK (2026-12-23, R-036)
import { AppEvents, ReactRNPlugin, RemId, PluginRem, BuiltInPowerupCodes, RichTextElementRemInterface, QueueInteractionScore, QueueItemType } from '@remnote/plugin-sdk';
import { deferDuringNativeDrill, isNativeDrillQueue, registerNativeDrillListeners } from '../lib/mastery_drill_native';
import { registerClusterRatingReadback } from '../lib/cluster_rating_readback';
import { FinalDrillEntry, buildDrillEntry } from '../lib/mastery_drill_status';
import { deferDuringLearnNew, noteCoolingRating, registerQueueCoolingListeners } from '../lib/queue_cooling_skip';
import { registerRecognitionFirst } from '../lib/recognition_first';
import * as _ from 'remeda';
import { FORK_FEATURES } from '../lib/fork_gates';
import { dismissNotices, showNoticeSurely } from '../lib/notice'; // FORK (2026-12-28)
import { untilAnswered } from '../lib/track'; // FORK (2026-12-28)
import {
  allIncrementalRemKey,
  allIncrementalRemSlimKey,
  priorityCalcScopeRemIdsKey,
  priorityCalcScopeCompletenessKey,
  currentSubQueueIdKey,
  priorityShieldHistoryKey,
  cardPriorityShieldHistoryKey,
  documentPriorityShieldHistoryKey,
  seenRemInSessionKey,
  seenCardInSessionKey,
  allCardPriorityInfoKey,
  documentCardPriorityShieldHistoryKey,
  queueSessionCacheKey,
  currentScopeRemIdsKey,
  powerupCode,
  dismissedPowerupCode,
  repHistorySlotCode,
  incrementalQueueActiveKey,
  queueSlotSwapKey, // FORK (2026-10-11, Deviation 16)
  queueSwapRequestKey, // FORK (2026-10-11, Deviation 16)
  currentIncRemKey, // FORK (2026-10-11)
  queueHeldCandidateKey, // FORK (2026-10-11)
  queueReviewedInSessionKey, // FORK (2026-11-14)
  queueLeftAfterReviewKey, // FORK (2026-11-15)
  skippedAwayFromKey, // FORK (2026-12-31)
  currentIncrementalRemTypeKey,
  displayWeightedShieldId,
  flashcardBarShieldModeKey,
  sourceFloatingActiveIdKey,
  autoFocusQueueDashboardId,
  pendingQueueDashboardRefocusKey,
  flashcardHistoryTextLimit,
  remHistoryTextLimit,
  enableMasteryDrillId,
  autoRefreshPriorityQueueId,
} from '../lib/consts';
import {
  CardPriorityInfo,
  QueueSessionCache,
  autoAssignCardPriority,
  calculateCardRemPercentilesFromCards,
  expandCardInfosToCards,
  isPerCardDue,
  PerCardShieldItem,
  getCardPriority,
  setCardPriority,
  PrioritySource,
} from '../lib/card_priority';
import { IncrementalRem, getIncrementalRemFromRem, isKnownIncRemId } from '../lib/incremental_rem';
import { markIncRemDirty } from '../lib/incremental_rem/persistence';
import { flushCacheUpdatesNow, flushRatedCardsNow, updateCardPriorityCache, updateCardPriorityCacheAfterRating } from '../lib/card_priority/cache';
// Static, never `await import()`: a lazily loaded chunk fails in the index
// sandbox (classic-script eval of `import.meta`), see the note in tracker.ts.
import { readCardPriorityByRem } from '../lib/card_priority/shared_read';
import { setCurrentIncrementalRem } from '../lib/incremental_rem';
import { dismissalUndone, keepHistoryOfUntagged } from '../lib/dismissed'; // FORK (2026-12-31, 2026-12-26): both
import { getPendingReviewNote, setPendingReviewNote } from '../lib/history_notes'; // FORK (2026-12-31)
import { IncrementalRep } from '../lib/incremental_rem/types';
import { isPriorityReviewDocument, extractOriginalScopeFromPriorityReview } from '../lib/priority_review_document';
import { ensureShieldCoolingScanned, runShieldCoolingScan } from '../lib/priority_review_document/shield_cooling_scan';
import { isPriorityQueueDoc, refreshPriorityQueue } from '../lib/priority_review_document/queue_doc';
import {
  calculateAllPercentiles,
  calculateWeightedShield,
} from '../lib/utils';
import {
  saveKBShield,
  saveDocumentShield,
  formatShieldSummary,
  ShieldSaveSummary,
  isIncRemDue,
  isCardDueOverdue,
  isPerCardDueOverdue,
  VerifyOptions,
  ShieldHistoryEntry,
} from '../lib/shield_history';
import { computeUnifiedShield } from '../lib/unified_shield';
import { resetQueueSession, clearSeenItems, calculateDueIncRemStats, getDueIncRemStats } from '../lib/session_helpers';
import { registerQueueCounter, clearQueueUI } from '../lib/ui_helpers';
import { buildComprehensiveScope, buildLightScope } from '../lib/scope_helpers';
import { SlimIncRem } from '../lib/incremental_rem/cache';
import { catchUpIncRemCache, dropIncRemFromCache, sameEntry, updateIncrementalRemCache } from '../lib/incremental_rem/cache'; // FORK (2026-12-23, R-061, R-068; 2026-12-30; 2026-12-31)
import { isPropertyRow } from '../lib/property_row'; // FORK (2026-12-31)
import { isMobileApp } from '../lib/mobile_experiments'; // FORK (2026-12-23, R-061)
import { safeRemTextToString } from '../lib/pdfUtils';
import {
  flashcardHistorySpec,
  remHistorySpec,
  prependHistoryEntry,
  readHistoryShard,
  writeHistoryShard,
} from '../lib/history_shards';
import { recordRatingWithoutEvent, registerQueueSessionTracking, saveCurrentSession, hasActiveSession } from '../lib/queue_session';
import { openQueueDashboard } from '../lib/queue_dashboard';
import { getEffectivePerformanceMode, lightModeIfKnown, shouldUseLightMode } from '../lib/mobileUtils';
import { primeQueuePrefetch, flushPendingServed, markShownThisSession } from '../lib/queue_prefetch';
import { shownInThisVisit } from '../lib/queue_prefetch'; // FORK (2026-11-15)
import dayjs from 'dayjs';
import { getIESetting } from '../lib/settings';
import { recordRemChangeEvent } from '../lib/rem_change_tape';
import { isOperationSuppressed } from '../lib/operation_suppression';
import { registerTagSubtreeCSSListeners } from '../lib/tag_subtree_css';
import { queueOfPath } from '../lib/queue_url'; // FORK (2026-11-15, R-038)
import { queueRouteKind } from '../lib/queue_route'; // FORK (2026-12-23)
import { rescueOpenQueue } from './callbacks'; // FORK (2026-12-23)
import { forgetHandTagged, noteHandTagged } from '../lib/hand_tagged'; // FORK (2026-12-23)

// Debounce/timeout constants
const CARD_PROCESSING_DEBOUNCE_MS = 2000;
const REM_CHANGE_DEBOUNCE_MS = 1000;

type ResetSessionItemCounter = () => void;

type QueueScopeResolution = {
  scopeForPriorityCalc: RemId | null | undefined;
  scopeForItemSelection: RemId | null;
  originalScopeId: RemId | null | undefined;
  isPriorityReviewDoc: boolean;
};


/**
 * Determines which scope IDs should be used for item selection and priority
 * calculations when entering the queue.
 *
 * - For regular queues both scopes stay on the incoming `subQueueId`.
 * - For Priority Review Docs, item selection stays on that generated document
 *   while priority calculations use the original scope (or `null` for full KB).
 * - If the title cannot be parsed we only mark `isPriorityReviewDoc` so callers
 *   can react without inheriting a stale scope.
 *
 * @param plugin Plugin instance to access the RemNote API.
 * @param subQueueId RemId of the active queue or `null`.
 * @returns Resolved scopes plus the Priority Review flag.
 */
async function resolveQueueScopes(
  plugin: ReactRNPlugin,
  subQueueId: RemId | null | undefined
): Promise<QueueScopeResolution> {
  const baseScopes: QueueScopeResolution = {
    scopeForPriorityCalc: subQueueId || null,
    scopeForItemSelection: subQueueId || null,
    originalScopeId: subQueueId || null,
    isPriorityReviewDoc: false,
  };

  if (!subQueueId) {
    return baseScopes;
  }

  const queueRem = await plugin.rem.findOne(subQueueId);
  if (!queueRem) {
    return baseScopes;
  }

  const isPriorityReviewDoc = await isPriorityReviewDocument(queueRem);
  if (!isPriorityReviewDoc) {
    return baseScopes;
  }

  console.log('QUEUE ENTER: Priority Review Document detected!');

  const extractedScopeId = await extractOriginalScopeFromPriorityReview(queueRem);

  if (extractedScopeId === undefined) {
    console.warn('QUEUE ENTER: Could not extract scope from Priority Review Document');
    return { ...baseScopes, isPriorityReviewDoc: true };
  }

  console.log('QUEUE ENTER: Priority Review Document setup:');
  console.log(`  - Item selection from: Priority Review Doc (${subQueueId})`);
  console.log(
    `  - Priority calculations for: ${extractedScopeId ? `Original scope (${extractedScopeId})` : 'Full KB'
    }`
  );

  return {
    scopeForPriorityCalc: extractedScopeId,
    scopeForItemSelection: subQueueId,
    originalScopeId: extractedScopeId,
    isPriorityReviewDoc: true,
  };
}

/**
 * Registers a listener that runs after the user exits the queue to flush caches and persist shield history.
 *
 * @param plugin Plugin instance to interact with RemNote APIs.
 * @param resetSessionItemCounter Callback to reset the session counter UI.
 */
export function registerQueueExitListener(
  plugin: ReactRNPlugin,
  resetSessionItemCounter: ResetSessionItemCounter
) {
  plugin.event.addListener(AppEvents.QueueExit, undefined, async ({ subQueueId: rawSubQueueId }) => {
    const enteredBefore = queueEnteredAt; // FORK (2026-12-26): see the last reset below
    // The regular-queue Mastery Drill's one-session document gets no document shield (see QueueEnter).
    const subQueueId = isNativeDrillQueue(rawSubQueueId) ? undefined : rawSubQueueId;
    // Safety net: always clear the incremental queue flag on exit.
    // The QueueComponent's useEffect cleanup may not fire if its iframe is destroyed abruptly.
    await plugin.storage.setSession(incrementalQueueActiveKey, false);
    await plugin.storage.setSession(currentIncrementalRemTypeKey, undefined);

    // Commit the last served IncRem before anything reads the seen list below:
    // its normal confirmation would have arrived on the next GetNextCard call,
    // which never happens for the final item of a session.
    await flushPendingServed(plugin);

    await flushCacheUpdatesNow(plugin);

    // RemNote fires QueueExit with no subQueueId, so the queue that was open is
    // read from the id QueueEnter stored — and read NOW: resetQueueSession below
    // clears it, and the Priority Queue auto-refresh needs it after that.
    const exitQueueId: RemId | null =
      subQueueId || (await plugin.storage.getSession<RemId | null>(currentSubQueueIdKey)) || null;

    // FORK (2026-08-15, review §2.8): reset the session state FIRST.
    //
    // This used to run at the very END of the handler, after the scope read and the
    // shield block — and nothing sequences this handler's tail against the QueueEnter
    // listener. Re-entering the queue quickly meant the reset could land inside the
    // session that had already started: a scoped queue lost its scope (so GetNextCard
    // injected KB-wide) and incrementalQueueActiveKey went false, which stops
    // queue_info_bar bailing and draws a second info bar under IncRems. Both failures
    // are silent. ⚠️ The shield save below DOES read keys this clears: originalScopeId,
    // priorityCalcScopeRemIds, priorityCalcScopeCompletenessKey, currentSubQueueIdKey, the
    // two seen lists and the two skip…HistorySave flags. It runs only outside Light Mode,
    // which this fork never leaves; if Full Mode ever returns, read those keys before this
    // reset.
    await resetQueueSession(plugin);

    const originalScopeId = await plugin.storage.getSession<string | null>('originalScopeId');
    const priorityCalcScopeRemIds = await plugin.storage.getSession<RemId[] | null>(priorityCalcScopeRemIdsKey);

    // Everything the shield save computes is gathered here and printed once, at
    // the end, instead of a dozen lines as it goes.
    const exitStartedAt = Date.now();
    const summary: string[] = [
      `queue ${exitQueueId ?? 'ad-hoc'} · priority scope ${(priorityCalcScopeRemIds?.length || 0).toLocaleString()} Rems · ` +
        `history scope ${originalScopeId ?? (originalScopeId === null ? 'Full KB' : 'unknown')}`,
    ];
    const shieldLine = (r: ShieldSaveSummary) => summary.push(formatShieldSummary(r));
    const verifyNotes: string[] = [];

    if (!(await shouldUseLightMode(plugin))) {

      const skipCardHistorySave = await plugin.storage.getSession<boolean>('skipCardHistorySave');
      const skipIncRemHistorySave = await plugin.storage.getSession<boolean>('skipIncRemHistorySave');

      const isCardCacheLoaded = await plugin.storage.getSession<boolean>('card_priority_cache_fully_loaded');
      const isIncRemCacheLoaded = await plugin.storage.getSession<boolean>('inc_rem_cache_fully_loaded');

      const shouldSaveCard = isCardCacheLoaded || !skipCardHistorySave;
      const shouldSaveIncRem = isIncRemCacheLoaded || !skipIncRemHistorySave;

      const allIncRems = (await plugin.storage.getSession<IncrementalRem[]>(allIncrementalRemKey)) || [];
      const allCardInfos = (await plugin.storage.getSession<CardPriorityInfo[]>(allCardPriorityInfoKey)) || [];
      const seenRemIds = (await plugin.storage.getSession<string[]>(seenRemInSessionKey)) || [];
      const seenCardIds = (await plugin.storage.getSession<string[]>(seenCardInSessionKey)) || [];

      const displayWeighted = await getIESetting(plugin, displayWeightedShieldId);

      // Save KB-level shields. Cards first: the unified Priority Shield, stored
      // on the IncRem entry, needs the card side's verified top missed priority,
      // and each history key must be written once per exit.
      // Card KB shield: recorded over the PER-CARD universe, the same one the
      // queue's shield and the Weighted Shield popup use. It used to be recorded
      // over CardPriorityInfo[] — one entry per Rem-with-cards — so the stored
      // series described a different population from the one on screen: 45,350
      // against 67,597, and a weighted shield several points apart.
      const startOfToday = dayjs().startOf('day').valueOf();
      const allCardItems = expandCardInfosToCards(allCardInfos);
      const cardVerifyOptions: VerifyOptions<PerCardShieldItem> = {
        getCards: async (item) => {
          const rem = await plugin.rem.findOne(item.remId);
          return rem ? await rem.getCards() : [];
        },
        dueThreshold: startOfToday,
        notes: verifyNotes,
      };

      // Cooling, judged NOW rather than read from the last refresh: the siblings
      // reviewed in this very session are the ones that make the top unreviewed
      // due Rems ineligible, and only a fresh scan knows about them. The shield
      // is a minimum, so only the head of the ranking can move it — the top
      // overdue Rems by priority, KB-wide and in the document scope, are enough
      // and cost about a second. Published to the cache so the next session's
      // live shield starts from the same knowledge.
      let coolingRemIds: ReadonlySet<string> = new Set();
      if (shouldSaveCard) {
        try {
          const scan = await runShieldCoolingScan(plugin, {
            allCardInfos,
            seenRemIds: seenCardIds,
            scopeRemIds: priorityCalcScopeRemIds,
            scopeRemId: originalScopeId ?? null,
          });
          coolingRemIds = scan.excludedIds;
          summary.push(
            `cooling: ${scan.coolingInHead} of ${scan.checked} top overdue Rems cooling, ` +
              `${scan.held.length} held back by a cooling ancestor; all excluded from the shield`
          );
        } catch (e) {
          console.warn('[QueueExit] Cooling scan failed; the shield is saved without the exclusion:', e);
        }
      }

      // The card side of the unified shield: undefined = unusable (not saved
      // this exit), null = nothing missed.
      let cardKbAbsolute: number | null | undefined;
      if (shouldSaveCard) {
        const cardKb = await saveKBShield(
          plugin,
          allCardItems,
          (item) => isPerCardDueOverdue(item, startOfToday),
          seenCardIds,
          cardPriorityShieldHistoryKey,
          'Card',
          displayWeighted,
          cardVerifyOptions,
          coolingRemIds
        );
        shieldLine(cardKb);
        if (cardKb.status) cardKbAbsolute = cardKb.status.absolute;
        else if (isCardCacheLoaded && allCardItems.length === 0) cardKbAbsolute = null;
      } else {
        summary.push('KB  Card   skipped: cache incomplete');
      }

      const seenRemSet = new Set(seenRemIds);
      const seenCardSet = new Set(seenCardIds);
      const unifiedExtend = (
        incRems: IncrementalRem[],
        cards: PerCardShieldItem[],
        cardAbsolute: number | null
      ) => (status: ShieldHistoryEntry) => {
        status.unified = computeUnifiedShield({
          incRems,
          isIncRemDue: (r) => isIncRemDue(r) && !seenRemSet.has(r.remId),
          cards,
          isCardDue: (c) => isPerCardDueOverdue(c, startOfToday) && !seenCardSet.has(c.remId),
          incRemAbsolute: status.absolute,
          cardAbsolute,
          computeWeighted: displayWeighted,
        });
      };

      if (shouldSaveIncRem) {
        shieldLine(await saveKBShield(
          plugin, allIncRems as any, isIncRemDue, seenRemIds, priorityShieldHistoryKey, 'IncRem', displayWeighted,
          undefined, undefined,
          cardKbAbsolute === undefined ? undefined : unifiedExtend(allIncRems, allCardItems, cardKbAbsolute)
        ));
        if (cardKbAbsolute === undefined) summary.push('KB  Priority skipped: card side not saved');
      } else {
        summary.push('KB  IncRem skipped: cache incomplete (Priority Shield not saved)');
      }

      // Save document-level shields if scope exists
      const historyKey = originalScopeId || subQueueId || await plugin.storage.getSession<string>(currentSubQueueIdKey);

      // Document shields are computed by intersecting the (now complete) caches
      // with the scope FROZEN AT QUEUE ENTER. So they need a guard the KB shields
      // above do not: `shouldSaveIncRem` asks "is the cache loaded now", which by
      // exit is true even when the scope was materialised from an empty cache
      // half an hour earlier. Intersecting a full cache with a truncated scope
      // produces a plausible-looking, wrong universe — 239 IncRems instead of
      // 5,525 in the session that surfaced this. Skipping the entry is the
      // correct outcome; a wrong entry is permanent and indistinguishable from a
      // real drop in the user's shield history.
      const scopeCompleteness =
        (await plugin.storage.getSession<{ incRem: boolean; card: boolean; fullKb: boolean }>(
          priorityCalcScopeCompletenessKey
          // absent = session predating this key; assume complete and behave as before
        )) ?? { incRem: true, card: true, fullKb: false };

      // Recovery: a full-KB scope is just "every card rem plus every incremental
      // rem", and by now both caches HAVE finished loading. So when it was built
      // truncated we can reconstruct it exactly rather than throw the session's
      // shield history away. Only valid for the full-KB branch — a tree-walked
      // scope is not derivable from the caches and must not be faked.
      let docScopeRemIds = priorityCalcScopeRemIds;
      let scopeUsable = { incRem: scopeCompleteness.incRem, card: scopeCompleteness.card };
      if (scopeCompleteness.fullKb && (!scopeCompleteness.incRem || !scopeCompleteness.card)) {
        if (isIncRemCacheLoaded && isCardCacheLoaded) {
          docScopeRemIds = Array.from(
            new Set<RemId>([
              ...allCardInfos.map((info) => info.remId).filter((id): id is RemId => !!id),
              ...allIncRems.map((rem) => rem.remId),
            ])
          );
          scopeUsable = { incRem: true, card: true };
          summary.push(
            `rebuilt the full-KB priority scope from the finished caches: ` +
              `${priorityCalcScopeRemIds?.length ?? 0} to ${docScopeRemIds.length} Rems (built while a cache was loading)`
          );
        }
      }

      if (historyKey && docScopeRemIds && docScopeRemIds.length > 0) {
        let cardDocAbsolute: number | null | undefined;
        if (shouldSaveCard && scopeUsable.card) {
          const cardDoc = await saveDocumentShield(
            plugin,
            allCardItems,
            docScopeRemIds,
            (item) => isPerCardDueOverdue(item, startOfToday),
            seenCardIds,
            documentCardPriorityShieldHistoryKey,
            historyKey,
            'Card',
            displayWeighted,
            cardVerifyOptions,
            coolingRemIds
          );
          shieldLine(cardDoc);
          if (cardDoc.status) cardDocAbsolute = cardDoc.status.absolute;
        } else if (shouldSaveCard) {
          summary.push('Doc Card   skipped: scope built before the card cache finished loading');
        }

        if (shouldSaveIncRem && scopeUsable.incRem) {
          const docScopeSet = new Set(docScopeRemIds);
          shieldLine(await saveDocumentShield(
            plugin,
            allIncRems as any,
            docScopeRemIds,
            isIncRemDue,
            seenRemIds,
            documentPriorityShieldHistoryKey,
            historyKey,
            'IncRem',
            displayWeighted,
            undefined,
            undefined,
            cardDocAbsolute === undefined
              ? undefined
              : unifiedExtend(
                  allIncRems.filter((r) => docScopeSet.has(r.remId)),
                  allCardItems.filter((c) => docScopeSet.has(c.remId)),
                  cardDocAbsolute
                )
          ));
          if (cardDocAbsolute === undefined) summary.push('Doc Priority skipped: card side not saved');
        } else if (shouldSaveIncRem) {
          summary.push('Doc IncRem skipped: scope built before the IncRem cache finished loading');
        }
        if (historyKey) summary.push(`doc history key ${historyKey}`);
      } else {
        summary.push('Doc shields skipped: no scope id or priority scope');
      }
    } else {
      summary.push('light mode: shield history not saved');
    }

    // FORK (2026-08-15, review §2.8): see the note at the top of this handler — the
    // reset now runs FIRST, so it cannot land inside an already-started next session.
    // (Kept here as a no-op comment marker; the call itself moved up.)
    if (verifyNotes.length) summary.push(`verify: ${verifyNotes.join(' | ')}`);
    console.log(`[QueueExit] Shield summary (${Date.now() - exitStartedAt}ms)\n  ${summary.join('\n  ')}`);

    // FORK (2026-12-26): some 25 calls after the exit. A queue entered meanwhile has its own preparation by
    // now, and one without flashcards stayed on RemNote's finished screen when this emptied it.
    if (enteredBefore === queueEnteredAt) resetSessionItemCounter();

    // The Priority Queue document you just practised is drained of what you
    // reviewed and topped back up, so it is ready before the next Practice.
    // Off the exit path: the delay keeps the bridge free for RemNote's own
    // teardown, and the guard is skipped because this IS the moment the queue
    // closes — the URL may still read /flashcards for a beat.
    if (FORK_FEATURES.priorityReviewDocs) void schedulePriorityQueueAutoRefresh(plugin, exitQueueId); // FORK (Deviation 13)
  });
}

async function schedulePriorityQueueAutoRefresh(plugin: ReactRNPlugin, queueId: RemId | null) {
  const tag = '[QueueExit] Priority Queue auto-refresh';
  try {
    if (!queueId) {
      console.log(`${tag}: skipped, no queue id (an ad-hoc or Practice All session)`);
      return;
    }
    if (!(await getIESetting(plugin, autoRefreshPriorityQueueId))) {
      console.log(`${tag}: skipped, the setting is off`);
      return;
    }
    // Light Mode exists to keep the plugin off the heavy KB-wide reads, and a
    // refresh makes them (the drain and the cooling scan each read every card
    // in the KB). Doing that at every queue exit would make Light Mode — and
    // mobile, where it is on by default — anything but light. The popup's
    // Refresh and Practice still work, so a Priority Queue can be built on
    // request.
    if (await shouldUseLightMode(plugin)) {
      console.log(`${tag}: skipped, Light Mode (refresh from the Priority Queue popup instead)`);
      return;
    }
    const doc = await plugin.rem.findOne(queueId);
    if (!doc) {
      console.log(`${tag}: skipped, queue document ${queueId} not found`);
      return;
    }
    if (!(await isPriorityQueueDoc(doc))) {
      console.log(`${tag}: skipped, ${queueId} is not a Priority Queue document`);
      return;
    }
    console.log(`${tag}: scheduled for ${queueId} in 2.5s`);
    setTimeout(async () => {
      try {
        const startedAt = Date.now();
        console.log(`${tag}: started for ${queueId}`);
        const result = await refreshPriorityQueue(plugin, {
          scopeRemId: await extractOriginalScopeFromPriorityReview(doc) ?? null,
          skipQueueGuard: true,
        });
        // The paused filter speaks up here too: this refresh happens with no
        // popup open, so the toast is the only place a skipped Rem is visible.
        const paused = result.selection?.skippedPausedItems ?? [];
        const highPaused = paused.filter((s) => s.priority < 20).length;
        console.log(
          `${tag}: done in ${Date.now() - startedAt}ms, holding ${result.holding.total}, ` +
            `drained ${result.drained.reviewed} reviewed, ${result.drained.cooling} cooling, ` +
            `${result.drained.ancestor} ancestor-held, ${result.drained.missing} missing, ` +
            `added ${result.added.total}, ${paused.length} paused skipped`
        );
        await plugin.app.toast(
          `Priority Queue refreshed: ${result.holding.total} items ready ` +
            `(drained ${result.drained.reviewed + result.drained.cooling + result.drained.ancestor + result.drained.missing}, added ${result.added.total})` +
            (result.drained.ancestor
              ? `. 🎭 ${result.drained.ancestor} held back for a due parent, which comes first`
              : '') +
            (paused.length
              ? `. ⚠️ ${paused.length} skipped in paused documents` +
                (highPaused ? `, ${highPaused} of them HIGH PRIORITY` : '') +
                ' — open the Priority Queue popup and Refresh to see them.'
              : '.')
        );
      } catch (e) {
        console.error(`${tag}: failed`, e);
      }
    }, 2500);
  } catch (e) {
    console.error(`${tag}: scheduling failed`, e);
  }
}

// FORK (2026-12-25, reproduced live): which queue visit we are in. Goes up when a queue is entered and
// when the URL is outside every queue. An entry has to read its document's scope before it can say what
// the queue holds (30 s for a folder of 58,000 Rems), and the queue may be gone by then: an entry whose
// number is no longer this one stops (runQueueEnter). Without that, a big folder's queue, opened and
// left, turned the small one opened after it into its own half a minute later: "+ 1347" on the counter
// instead of "+ 3", and items from outside the document.
let queueVisit = 0;
// FORK (2026-12-26): when the last entry began (0: none yet), and the way to run one for a queue that
// RemNote did not say was entered (both registerQueueEnterListener).
let queueEnteredAt = 0;
/** (2026-12-28) … and which queue that was for: a document's id, '' for one without a document, null: none yet. */
let queueEntered: string | null = null;
let enterOpenQueue: ((subQueueId: string | undefined) => Promise<void>) | undefined;
/** (2026-12-28) The notice that a queue could not be entered; one at a time. */
const ENTRY_NOTICE = 'queue-entry';
/** How long after the address changed to a queue its QueueEnter is waited for (seen live: 12 to 200 ms). */
const ENTER_EVENT_WAIT_MS = 1500;
/** An entry this shortly before the change of address counts as this queue's own. */
const ENTER_EVENT_EARLY_MS = 500;

/**
 * Registers the global `AppEvents.URLChange` listener (triggered on any internal navigation)
 * to tear down queue-specific UI whenever the user leaves the /flashcards view.
 *
 * @param plugin Plugin instance for accessing window and UI helpers.
 */
export function registerURLChangeListener(
  plugin: ReactRNPlugin,
  resetSessionItemCounter?: ResetSessionItemCounter // FORK (2026-11-15)
) {
  let wasInQueue = false;
  // FORK (2026-11-15): the queue the URL showed last — '' the daily queue, a document's id for
  // its queue, null outside every queue (lib/queue_url.ts).
  let lastQueue: string | null = null;
  void plugin.window
    .getURL()
    .then((url) => {
      const q = queueOfPath(url);
      if (lastQueue === null && q.inQueue) lastQueue = q.subQueueId ?? '';
    })
    .catch(() => {});
  plugin.event.addListener(AppEvents.URLChange, undefined, async () => {
    const changedAt = Date.now();
    const visitBefore = queueVisit; // FORK (2026-12-26): before the question, see `enteredSince`
    const url = await plugin.window.getURL();
    // FORK (2026-11-15, reproduced live): leaving a queue — or moving to another one — ends its
    // visit: the GetNextCard bookkeeping and the prefetch go, as on QueueExit, which RemNote does
    // not fire when the queue is left by navigation (Open, a link). Kept, that state was still
    // "ready" when the same queue was opened again, and RemNote's first requests were answered
    // from it before QueueEnter's handler reset it — the reset then forgot the item RemNote was
    // holding, and it was served a second time later in the session.
    // Outside a queue the reset is unconditional — the plugin may have started inside the queue,
    // with no URL change yet to compare with — and it touches module state only.
    const openQueue = queueOfPath(url);
    const thisQueue = openQueue.inQueue ? openQueue.subQueueId ?? '' : null;
    // FORK (2026-12-26, reproduced live, 4 of 9): QueueEnter follows the change of address by 12 to 20 ms,
    // and so does the answer above. An entry that began meanwhile is newer than this change, whatever the
    // address looks like, and has reset (or is resetting) for itself: it is neither ended nor emptied here.
    const enteredSince = queueVisit !== visitBefore;
    const outside = thisQueue === null && !enteredSince;
    if (outside) queueVisit++; // FORK (2026-12-25)
    if (outside || (!enteredSince && lastQueue !== null && thisQueue !== lastQueue)) resetSessionItemCounter?.();
    // FORK (2026-12-26): RemNote does not always say that a queue was entered (iOS). Without an entry the
    // queue was served and counted from the one before it. Nobody has entered this one a moment later: enter
    // it here. A QueueEnter that comes later still is simply the next visit.
    if (thisQueue !== null && thisQueue !== lastQueue && !enteredSince) {
      setTimeout(() => {
        // (2026-12-28) Only for the queue that is still open; and an entry just before counts when it was for this one. Of
        // two queues opened within two seconds, neither announced, the second was served and counted as the first.
        if (lastQueue !== thisQueue || queueVisit !== visitBefore) return;
        if (queueEntered === thisQueue && queueEnteredAt > changedAt - ENTER_EVENT_EARLY_MS) return;
        console.log('[QueueEnter] no event for the queue the address shows; entering it.');
        void enterOpenQueue?.(openQueue.subQueueId);
      }, ENTER_EVENT_WAIT_MS);
    }
    lastQueue = thisQueue;
    // Entering a queue: forget the editor selection, or a queue command run in the
    // next seconds would act on it instead of the card. Here as well as in
    // QueueEnter, which does not always fire (iOS). Only on the way in, so a
    // previewer selection made during the session is kept.
    const inQueue = /\/(flashcards|need_to_learn)/.test(url);
    // What the Super Light Mode Rem-change listener goes by (QueueEnter may not fire).
    superLightQueueOpen = inQueue;
    if (inQueue && !wasInQueue) await clearSelectionCache(plugin);
    wasInQueue = inQueue;
    if (outside) { // FORK (2026-12-26): Learn New (/need_to_learn/…) is a queue; upstream asks for '/flashcards'
      clearQueueUI(plugin);
      await setCurrentIncrementalRem(plugin, undefined);
      // Leaving the queue by navigation (Review in Editor, a link, a tab switch)
      // fires no QueueExit, and the queue widget's unmount cleanup is lost with
      // its iframe — so an IncRem turn would otherwise leave this flag true for
      // the rest of the session, and every "is a queue open?" check believes it.
      await plugin.storage.setSession(incrementalQueueActiveKey, false);
      await plugin.storage.setSession(currentIncrementalRemTypeKey, undefined);
    }
    // Same gap for the cluster sibling broadcast (card_info_bar): outside a queue it
    // describes a card nobody is looking at. See lib/queue_visible_card.
    if (!/\/(flashcards|need_to_learn)/.test(url)) {
      await plugin.storage.setSession('clusterVisibleCardId', undefined);
    }

    // Trigger inc rem counter widget reactivity by updating current document ID
    try {
      const { currentDocumentIdKey } = await import('../lib/consts');
      const focusedRem = await plugin.focus.getFocusedRem();
      const documentId = focusedRem?._id || null;
      await plugin.storage.setSession(currentDocumentIdKey, documentId);
    } catch (error) {
      // console.error('Failed to update document ID for counter:', error);
    }
  });
}

// ---------------------------------------------------------------------------
// Super Light Mode (lib/super_light.ts)
// ---------------------------------------------------------------------------

/**
 * Whether a queue is open, in Super Light Mode. Module state, read synchronously at
 * the top of the Rem-change listener. Set by QueueEnter/QueueExit and by URLChange,
 * since QueueEnter does not always fire on iOS and navigation fires no QueueExit.
 */
let superLightQueueOpen = false;

/**
 * QueueEnter / QueueExit in Super Light Mode: which queue is open, and nothing else.
 *
 * The full listeners build the document scope (every descendant, portal and
 * relationship of the practised document), read both caches, prime the IncRem
 * prefetch, and on exit save the shields. None of that has a reader here: no
 * Incremental Rem enters the queue and no shield or relative priority is shown.
 * The session record (lib/queue_session) and the per-card records have listeners
 * of their own.
 */
function registerSuperLightQueueListeners(plugin: ReactRNPlugin) {
  plugin.event.addListener(AppEvents.QueueEnter, undefined, async ({ subQueueId: rawSubQueueId }) => {
    superLightQueueOpen = true;
    const subQueueId = isNativeDrillQueue(rawSubQueueId) ? undefined : rawSubQueueId;
    console.log('[SuperLight] QueueEnter: flashcards only, no scope or cache work. subQueueId:', subQueueId);
    // Read by "is a queue open?" checks, and by the queue's commands for their scope.
    await plugin.storage.setSession(currentSubQueueIdKey, subQueueId || null);
    await plugin.storage.setSession('originalScopeId', subQueueId || null);
    // An editor selection must not outrank the first cards (see registerURLChangeListener).
    await clearSelectionCache(plugin);
  });

  plugin.event.addListener(AppEvents.QueueExit, undefined, async () => {
    superLightQueueOpen = false;
    await plugin.storage.setSession(currentSubQueueIdKey, null);
    await plugin.storage.setSession('originalScopeId', null);
  });
}

/**
 * What the Rem-change listener knows of the Incremental Rems this session touched,
 * in Super Light Mode, where there is no IncRem cache to ask.
 *
 * The listener needs the state from BEFORE a change: when the Incremental tag is
 * removed by hand, the event arrives with the history slot already gone. Outside
 * this mode the cache holds that state. Here a Rem is remembered when it is focused
 * in the editor, and after each change to it, which covers a Rem the user is working
 * on. A tag removed from a Rem that was never focused in this session takes its
 * history with it; Dismiss and Done do not depend on this.
 */
const SUPER_LIGHT_RECENT_INCREMS_MAX = 100;
const superLightRecentIncRems = new Map<string, IncrementalRem>();

function rememberSuperLightIncRem(incRem: IncrementalRem | null | undefined) {
  if (!incRem) return;
  superLightRecentIncRems.delete(incRem.remId);
  superLightRecentIncRems.set(incRem.remId, incRem);
  if (superLightRecentIncRems.size > SUPER_LIGHT_RECENT_INCREMS_MAX) {
    superLightRecentIncRems.delete(superLightRecentIncRems.keys().next().value as string);
  }
}

function registerSuperLightFocusCapture(plugin: ReactRNPlugin) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  plugin.event.addListener(AppEvents.FocusedRemChange, undefined, () => {
    if (superLightQueueOpen) return;
    // The cursor passing over several Rems reads only the one it rests on.
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try {
        if (superLightQueueOpen || (await isOperationSuppressed(plugin))) return;
        const rem = await plugin.focus.getFocusedRem();
        if (!rem) return;
        rememberSuperLightIncRem(await getIncrementalRemFromRem(plugin, rem));
      } catch {
        /* a Rem not remembered only loses the hand-removal recovery */
      }
    }, 600);
  });
}

/**
 * Registers logic that runs when entering the queue to precompute scopes, caches, and UI state.
 *
 * @param plugin Plugin instance for storage/settings access.
 * @param resetSessionItemCounter Callback to clear per-session card counters.
 */
/**
 * Queue entry in Light Mode.
 *
 * With no card-priority cache there are no percentiles and no shield, so what a queue
 * entry owes the session is small: which Incremental Rems the queue covers (for the
 * prefetch behind GetNextCard), and how many of them are due (the "+ N" counter).
 *
 * Full Mode's entry also did the following here, for readers that only exist in Full
 * Mode:
 *  - read the (empty) card cache and the whole IncRem cache, ~8 MB, where the slim list
 *    (id, date, priority) answers both questions above;
 *  - wrote the session cache with every due IncRem and its history in it;
 *  - built the document scope with four relationship calls per Rem, twice for a
 *    Priority Review Document.
 */
async function enterQueueInLightMode(
  plugin: ReactRNPlugin,
  queue: {
    subQueueId: RemId | undefined;
    scopeForItemSelection: RemId | null;
    /** undefined: not a Priority Review Document's own scope; null: the whole KB. */
    scopeForPriorityCalc: RemId | null | undefined;
    isPriorityReviewDoc: boolean;
    /** FORK (87789a0 sync): starts the prefetch — never call primeQueuePrefetch here (runQueueEnter). */
    prime: () => void;
    /** FORK (2026-12-25): the queue was left, or another entered, since this entry began (queueVisit). */
    over: () => boolean;
  }
): Promise<void> {
  const { scopeForItemSelection, scopeForPriorityCalc, isPriorityReviewDoc, prime, over } = queue;
  // FORK (87789a0 sync, Deviation 13): the full scope, as in every version of this fork. Upstream's
  // quick one leaves out the sources, tagged Rems and backlinks of the Rems INSIDE the document,
  // and with them their Incremental Rems.
  // FORK (2026-12-25): and no longer than the queue is open — after a big folder's queue was left, the
  // plugin went on asking for half a minute, and the next queue waited for its first item meanwhile.
  const buildScope = (rnPlugin: ReactRNPlugin, scopeRemId: RemId) =>
    FORK_FEATURES.quickDocumentScope
      ? buildLightScope(rnPlugin, scopeRemId)
      : buildComprehensiveScope(rnPlugin, scopeRemId, over);

  const incRems: SlimIncRem[] =
    (await plugin.storage.getSession<SlimIncRem[]>(allIncrementalRemSlimKey)) ??
    (await plugin.storage.getSession<IncrementalRem[]>(allIncrementalRemKey)) ??
    [];

  if (!scopeForItemSelection) {
    // The global queue: no document scope to wait for.
    if (over()) return; // FORK (2026-12-26): or the counter below is written over the next queue's
    prime();
    const dueInKB = getDueIncRemStats(incRems); // FORK (Deviation 9): the urgent figure and the buckets too
    registerQueueCounter(plugin, dueInKB.count, dueInKB.priorityBuckets, dueInKB.urgentCount);
    return;
  }

  const scopeStartedAt = Date.now();
  const itemSelectionScope = await buildScope(plugin, scopeForItemSelection);
  const scopeMs = Date.now() - scopeStartedAt;
  // FORK (2026-12-25): from here on everything is written over what the queue open now has.
  if (over()) {
    console.log(`QUEUE ENTER (Light Mode): stopped after ${scopeMs}ms, the queue is no longer open.`);
    return;
  }
  await plugin.storage.setSession(currentScopeRemIdsKey, Array.from(itemSelectionScope));
  // The prefetch needs only the scope. Fire-and-forget, as in Full Mode.
  prime();

  // The scope priorities are judged in. In Light Mode its one reader is the Weighted
  // Shield popup (Incremental Rems only). A Priority Review Document judges them in
  // the scope it was made from, not in itself.
  let priorityCalcScope = itemSelectionScope;
  if (isPriorityReviewDoc && scopeForPriorityCalc !== undefined) {
    priorityCalcScope =
      scopeForPriorityCalc === null
        ? new Set<RemId>(incRems.map((r) => r.remId))
        : scopeForPriorityCalc === scopeForItemSelection
          ? itemSelectionScope
          : await buildScope(plugin, scopeForPriorityCalc);
  }
  if (over()) return; // FORK (2026-12-25)
  if (priorityCalcScope.size > 0) {
    await plugin.storage.setSession(priorityCalcScopeRemIdsKey, Array.from(priorityCalcScope));
    if (over()) return; // FORK (2026-12-26)
  }

  const due = getDueIncRemStats(incRems, itemSelectionScope); // FORK (Deviation 9)
  console.log(
    `QUEUE ENTER (Light Mode): scope ${itemSelectionScope.size} Rems (${scopeMs}ms), ` +
      `${due.count} due Incremental Rems.`
  );
  registerQueueCounter(plugin, due.count, due.priorityBuckets, due.urgentCount);
}

export function registerQueueEnterListener(
  plugin: ReactRNPlugin,
  resetSessionItemCounter: ResetSessionItemCounter
) {

  // FORK (2026-08-15): extracted from the listener so the activation bootstrap
  // below can run the exact same pre-calculation. See the note there.
  // FORK (10297b3 sync): `restoreShown` — the rems this session had already shown, when the
  // activation bootstrap re-runs queue entry after a plugin restart. Upstream now primes the
  // prefetch in the MIDDLE of this handler (as soon as the scope is known), no longer as its
  // last statement, so marking them seen only after the handler returns would leave seconds
  // in which GetNextCard could serve one of them again. primeQueuePrefetch resets the
  // prefetch state synchronously before it builds, so marking right after each call lands
  // after the reset and before any candidate exists (the build excludes seen rems).
  // FORK (2026-12-25): `visit` — the entry's number, taken from `queueVisit` when it began.
  const runQueueEnter = async (
    { subQueueId: rawSubQueueId }: { subQueueId?: string },
    visit: number,
    restoreShown?: RemId[]
  ) => {
    const over = () => visit !== queueVisit;
    // FORK (2026-11-15, reproduced live): RemNote can ask GetNextCard for the first items before
    // this handler gets here — twice within 3 ms when a document's queue was opened — and the
    // resets below (resetSessionItemCounter, then each prime) would forget them: the item RemNote
    // held for its next slot was served again later in the session. What this visit has already
    // handed out is carried over like restoreShown: taken before each reset, marked after it.
    const carried = new Set<RemId>(restoreShown ?? []);
    const carryServed = () => {
      for (const id of shownInThisVisit()) carried.add(id);
    };
    const restoreShownAfterPrime = () => {
      if (carried.size) markShownThisSession(plugin, Array.from(carried));
    };
    carryServed();
    // The regular-queue Mastery Drill's document exists for one session only: treat it like
    // the popup drill, as a KB-wide session, so no per-document shield or history is keyed to it.
    const subQueueId = isNativeDrillQueue(rawSubQueueId) ? undefined : rawSubQueueId;
    console.log('QUEUE ENTER: Starting session pre-calculation for subQueueId:', subQueueId);
    // FORK (87789a0 sync): the one place this handler starts the prefetch, in Light and Full Mode
    // alike. primeQueuePrefetch forgets what this visit has already handed out, so that is taken
    // before it — with whatever GetNextCard served while the scope was read — and marked after it.
    const prime = () => {
      if (over()) return; // FORK (2026-12-25): the prefetch is the next visit's by now
      carryServed(); // FORK (2026-11-15)
      void primeQueuePrefetch(plugin, subQueueId);
      restoreShownAfterPrime(); // FORK (10297b3 sync)
    };

    // Safety net: clear stale incremental queue flag from a previous session
    // whose iframe cleanup may not have fired.
    await plugin.storage.setSession(incrementalQueueActiveKey, false);
    await plugin.storage.setSession(currentIncrementalRemTypeKey, undefined);
    // A shield switched in the flashcard bar lasts one session; back to the setting.
    await plugin.storage.setSession(flashcardBarShieldModeKey, undefined);
    // An editor selection must not outrank the first cards (see registerURLChangeListener).
    await clearSelectionCache(plugin);

    if (over()) return; // FORK (2026-12-25)
    resetSessionItemCounter();
    await clearSeenItems(plugin);

    const {
      scopeForPriorityCalc,
      scopeForItemSelection,
      originalScopeId,
      isPriorityReviewDoc,
    } = await resolveQueueScopes(plugin, subQueueId);

    if (over()) return; // FORK (2026-12-25)
    await plugin.storage.setSession(currentSubQueueIdKey, subQueueId || null);
    await plugin.storage.setSession('originalScopeId', originalScopeId);
    await plugin.storage.setSession('isPriorityReviewDoc', isPriorityReviewDoc);

    if (await shouldUseLightMode(plugin)) {
      await enterQueueInLightMode(plugin, {
        subQueueId,
        scopeForItemSelection,
        scopeForPriorityCalc,
        isPriorityReviewDoc,
        prime, // FORK (87789a0 sync)
        over, // FORK (2026-12-25)
      });
      return;
    }

    await flushRatedCardsNow(plugin);
    const allCardInfos = (await plugin.storage.getSession<CardPriorityInfo[]>(allCardPriorityInfoKey)) || [];

    if (allCardInfos.length === 0) {
      console.warn('QUEUE ENTER: Card priority cache is empty! Flashcard calculations will be skipped.');
      await plugin.storage.setSession('skipCardHistorySave', true);
    } else {
      await plugin.storage.setSession('skipCardHistorySave', false);
    }

    const dueCardsInKB = !(await shouldUseLightMode(plugin)) ? allCardInfos.filter(info => info.dueCards > 0) : [];

    let docPercentiles: Record<RemId, number> = {};
    let dueCardsInScope: CardPriorityInfo[] = [];

    const allIncRems = (await plugin.storage.getSession<IncrementalRem[]>(allIncrementalRemKey)) || [];

    if (allIncRems.length === 0) {
      console.warn('QUEUE ENTER: Incremental Rem cache is empty! IncRem calculations will be skipped.');
      await plugin.storage.setSession('skipIncRemHistorySave', true);
    } else {
      await plugin.storage.setSession('skipIncRemHistorySave', false);
    }

    const dueIncRemsInKB = allIncRems?.filter(rem => Date.now() >= rem.nextRepDate) || [];
    let dueIncRemsInScope: IncrementalRem[] = [];
    let incRemDocPercentiles: Record<RemId, number> = {};
    let overdueCardsInKB: CardPriorityInfo[] = [];
    let overdueCardsInScope: CardPriorityInfo[] = [];

    if (!scopeForItemSelection) {
      // No document scope to wait for (the global queue): prime straight away.
      prime();
    }

    if (scopeForItemSelection) {
      console.log('QUEUE ENTER: Setting up scopes...');

      const startTime = Date.now();
      const itemSelectionScope = await buildComprehensiveScope(plugin, scopeForItemSelection);
      const elapsed = Date.now() - startTime;

      const scopeType = isPriorityReviewDoc ? 'Priority Review Doc' : 'Regular document comprehensive';
      console.log(`QUEUE ENTER: ${scopeType} scope: ${itemSelectionScope.size} items (${elapsed}ms)`);

      await plugin.storage.setSession(currentScopeRemIdsKey, Array.from(itemSelectionScope));
      // The IncRem prefetch needs only the scope, so it starts now rather than
      // after the priority and shield calculations below. Fire-and-forget: the
      // GetNextCard callback answers from module state once it lands, and yields
      // a flashcard turn if asked before.
      prime();

      let priorityCalcScope: Set<RemId> = new Set<RemId>();
      // Tree-walked scopes don't consult the caches, so they start out complete;
      // only the materialised full-KB branch below can be born truncated.
      let scopeCompleteness = { incRem: true, card: true, fullKb: false };

      if (isPriorityReviewDoc && scopeForPriorityCalc !== undefined) {
        if (scopeForPriorityCalc === null) {
          // This scope IS the caches — see priorityCalcScopeCompletenessKey. If
          // either is still loading, the id list it produces is permanently
          // missing that item type and a later load cannot repair it, so record
          // which halves are trustworthy alongside the scope itself.
          const [incRemCacheLoaded, cardCacheLoaded] = await Promise.all([
            plugin.storage.getSession<boolean>('inc_rem_cache_fully_loaded'),
            plugin.storage.getSession<boolean>('card_priority_cache_fully_loaded'),
          ]);
          // fullKb records that this scope is a pure function of the two caches,
          // which is what lets QueueExit rebuild it correctly if it was born
          // truncated. Tree-walked scopes cannot be reconstructed that way.
          scopeCompleteness = { incRem: !!incRemCacheLoaded, card: !!cardCacheLoaded, fullKb: true };

          const fullKbIds = [
            ...allCardInfos.map(info => info.remId).filter((id): id is RemId => !!id),
            ...allIncRems.map(rem => rem.remId),
          ];
          priorityCalcScope = new Set<RemId>(fullKbIds);
          console.log(`QUEUE ENTER: Priority Review Doc using FULL KB for priority calculations (${priorityCalcScope.size} rems).`);
          if (!scopeCompleteness.incRem || !scopeCompleteness.card) {
            console.warn(
              '[QueueEnter] FULL KB priority scope built from an INCOMPLETE cache ' +
                `(incRem loaded: ${scopeCompleteness.incRem}, card loaded: ${scopeCompleteness.card}). ` +
                'QueueExit will rebuild it from the finished caches before saving shield history.'
            );
          }
        } else {
          priorityCalcScope = await buildComprehensiveScope(plugin, scopeForPriorityCalc);
        }
      } else {
        priorityCalcScope = itemSelectionScope || new Set<RemId>();
      }

      if (priorityCalcScope.size > 0) {

        await plugin.storage.setSession(priorityCalcScopeRemIdsKey, Array.from(priorityCalcScope));
        await plugin.storage.setSession(priorityCalcScopeCompletenessKey, scopeCompleteness);

        if (!(await shouldUseLightMode(plugin))) {
          console.log('QUEUE ENTER: Full mode. Calculating session cache...');

          const startOfToday = dayjs().startOf('day').valueOf();

          const docCardInfos = allCardInfos.filter(info => priorityCalcScope.has(info.remId));
          // Per-card universe: each rem's doc-scope percentile is the mean rank
          // of its cards within the scoped per-card population (matches the
          // Weighted Shield and the kbPercentile in the global cache).
          docPercentiles = calculateCardRemPercentilesFromCards(docCardInfos);
          dueCardsInScope = dueCardsInKB.filter(info => priorityCalcScope.has(info.remId));

          const scopedIncRems = allIncRems.filter(rem => priorityCalcScope.has(rem.remId));
          // FORK (2026-10-11): shared ranks for one priority, like the KB rank beside it in the
          // queue chip (lib/utils.ts calculateRelativePercentile).
          incRemDocPercentiles = calculateAllPercentiles(scopedIncRems as any, { sharedTies: true });
          dueIncRemsInScope = dueIncRemsInKB.filter(rem => priorityCalcScope.has(rem.remId));

          // Pre-filter overdue card lists for the shield (start-of-today criterion)
          overdueCardsInKB = allCardInfos.filter(info => (info.dueCardsOverdue ?? 0) > 0);
          overdueCardsInScope = overdueCardsInKB.filter(info => priorityCalcScope.has(info.remId));

          console.log(`QUEUE ENTER: Priority calculations complete:`);
          console.log(`  - Cards in priority scope: ${docCardInfos.length}`);
          console.log(`  - Due cards in priority scope: ${dueCardsInScope.length}`);
          console.log(`  - Overdue cards in KB (start-of-today): ${overdueCardsInKB.length}`);
          console.log(`  - Overdue cards in scope (start-of-today): ${overdueCardsInScope.length}`);
          console.log(`  - IncRems in priority scope: ${scopedIncRems.length}`);
          console.log(`  - Due IncRems in priority scope: ${dueIncRemsInScope.length}`);

        } else {
          console.log('QUEUE ENTER: Light mode. Skipping session cache calculation.');
        }
      }

    }

    const sessionCache: QueueSessionCache = {
      docPercentiles,
      dueCardsInScope,
      dueCardsInKB,
      overdueCardsInKB,
      overdueCardsInScope,
      dueIncRemsInScope,
      dueIncRemsInKB,
      incRemDocPercentiles,
    };

    // Pre-compute Weighted Shield values if the setting is enabled
    const displayWeighted = await getIESetting(plugin, displayWeightedShieldId);
    if (displayWeighted && !(await shouldUseLightMode(plugin))) {
      const allIncRems_ws = (await plugin.storage.getSession<IncrementalRem[]>(allIncrementalRemKey)) || [];
      const seenRemIds_ws = (await plugin.storage.getSession<string[]>(seenRemInSessionKey)) || [];
      const seenCardIds_ws = (await plugin.storage.getSession<string[]>(seenCardInSessionKey)) || [];
      const storedScopeIds = (await plugin.storage.getSession<RemId[]>(priorityCalcScopeRemIdsKey)) || [];

      // Card KB weighted shield — per-CARD bucketing (not per-rem-with-cards).
      // Expand each CardPriorityInfo into one item per card so the percentile
      // ranks are over the actual card population, matching the Card Priority
      // × Memory Analytics tab.
      const seenCardIdsSet = new Set(seenCardIds_ws);
      const nowMs_ws = Date.now();
      const perCardDue = (item: {
        remId: string;
        nextRepetitionTime?: number | null;
        paused?: boolean;
      }) =>
        isPerCardDue(item, nowMs_ws) && !seenCardIdsSet.has(item.remId);

      if (allCardInfos.length > 0) {
        const allCardItems = expandCardInfosToCards(allCardInfos);
        sessionCache.weightedShieldCardKB = calculateWeightedShield(allCardItems, perCardDue);
      }

      // Card Doc weighted shield
      if (dueCardsInScope.length > 0 && storedScopeIds.length > 0) {
        const scopeSet = new Set(storedScopeIds);
        const docCardItems = expandCardInfosToCards(
          allCardInfos.filter((info) => scopeSet.has(info.remId))
        );
        if (docCardItems.length > 0) {
          sessionCache.weightedShieldCardDoc = calculateWeightedShield(docCardItems, perCardDue);
        }
      }

      // IncRem KB weighted shield
      if (allIncRems_ws.length > 0) {
        sessionCache.weightedShieldIncRemKB = calculateWeightedShield(
          allIncRems_ws,
          (rem) => Date.now() >= rem.nextRepDate && !seenRemIds_ws.includes(rem.remId)
        );
      }

      // IncRem Doc weighted shield
      if (dueIncRemsInScope.length > 0 && storedScopeIds.length > 0) {
        const scopeSet = new Set(storedScopeIds);
        const docIncRemItems = allIncRems_ws.filter(rem => scopeSet.has(rem.remId));
        if (docIncRemItems.length > 0) {
          sessionCache.weightedShieldIncRemDoc = calculateWeightedShield(
            docIncRemItems,
            (rem) => Date.now() >= rem.nextRepDate && !seenRemIds_ws.includes(rem.remId)
          );
        }
      }

      console.log(`QUEUE ENTER: Weighted shields computed - CardKB: ${sessionCache.weightedShieldCardKB}, CardDoc: ${sessionCache.weightedShieldCardDoc}, IncRemKB: ${sessionCache.weightedShieldIncRemKB}, IncRemDoc: ${sessionCache.weightedShieldIncRemDoc}`);
    }

    await plugin.storage.setSession(queueSessionCacheKey, sessionCache);
    console.log('QUEUE ENTER: Pre-calculation complete. Session cache has been saved.');

    // The live shield excludes cooling Rems from a scan kept in session storage,
    // which a restart empties. If nothing has scanned yet in this RemNote run —
    // a queue opened before the startup scan finished — run it now, in the
    // background: the live shield watches that data and corrects itself when it
    // lands. No-op once any scan has published, in Light Mode, or while the card
    // cache is still loading.
    if (FORK_FEATURES.shields) void ensureShieldCoolingScanned(plugin, 'queue entry'); // FORK (Deviation 13)

    // The mode in effect, not the setting: with the setting on Full and Light Mode
    // coming from the phone or browser rule, a document queue's counter showed "+ 0".
    const performanceMode = await getEffectivePerformanceMode(plugin);
    const dueIncRemStats = await calculateDueIncRemStats(
      plugin,
      allIncRems,
      sessionCache,
      isPriorityReviewDoc,
      scopeForItemSelection,
      performanceMode
    );

      // FORK (Deviation 9): pass the priority buckets too — the console line and
      // the fork's distribution depend on them.
      registerQueueCounter(
        plugin,
        dueIncRemStats.count,
        dueIncRemStats.priorityBuckets,
        dueIncRemStats.urgentCount // FORK (Deviation 9): the parenthesised priority-below-10 figure
      );
      // (10297b3 sync: upstream primes the IncRem prefetch earlier in this handler now — as
      // soon as the scope is known — so the trailing primeQueuePrefetch call is gone.)
  };

  // FORK (2026-12-23, review of the 87789a0 sync): what this listener has heard since the plugin
  // started, for the activation bootstrap below — nothing, an entry that ran before the Incremental
  // Rems were loaded ('early'), or a complete one.
  let heardEntry = 'none' as 'none' | 'early' | 'complete';

  let entrySaid = false; // FORK (2026-12-28): that the entry into a queue failed for good
  /**
   * FORK (2026-12-28, reproduced live): the entry, begun anew when RemNote refuses one of its calls (reading a big
   * folder's scope takes thousands). Without it that queue had no Incremental Rem for the whole visit, no "+ N", and
   * nothing said so. What it has handed out by then is carried over (`carryServed`).
   */
  const enterWhole = async (data: { subQueueId?: string }, visit: number, restoreShown?: RemId[]) => {
    const goOn = () => visit === queueVisit;
    // What was said of the queue before is not true of this one.
    if (entrySaid) void dismissNotices(plugin, ENTRY_NOTICE).then(() => (entrySaid = false), () => undefined);
    await untilAnswered(
      'the entry into a queue',
      async () => {
        if (goOn()) await runQueueEnter(data, visit, restoreShown);
      },
      { tries: 5 }
    ).catch(async (error) => {
      if (goOn()) {
        entrySaid = true;
        await showNoticeSurely(plugin, {
          id: ENTRY_NOTICE,
          title: 'No Incremental Rems here',
          message: 'RemNote did not answer when this queue was opened. Close it and open it again to get its Incremental Rems.',
          tone: 'error',
        });
      }
      throw error;
    });
  };

  // FORK (2026-12-26): by name, for a queue whose event does not come (registerURLChangeListener).
  const onQueueEnter = async (data: { subQueueId?: string }) => {
    const visit = ++queueVisit; // FORK (2026-12-25)
    queueEnteredAt = Date.now(); // FORK (2026-12-26)
    queueEntered = data.subQueueId ?? ''; // FORK (2026-12-28)
    if (heardEntry === 'none') heardEntry = 'early'; // from here on the stored lists are this visit's
    // FORK (2026-10-11, reproduced live): a 🔄 swap never outlives its queue session.
    // resetQueueSession clears both keys on QueueExit, but leaving the queue by navigation
    // (Open, a link, a document) fires no QueueExit, so the swap carried into the next
    // session and, when its slot rem came up again, the queue showed the swapped-in rem in
    // its place for the whole session (Deviation 16). Here, not in runQueueEnter: the
    // activation bootstrap below also runs that, while the queue is open, and clearing the
    // swap there put the set-aside item back on screen after a plugin restart.
    // FORK (2026-12-28): a refused one of these is no reason to have no entry.
    const clear = (key: string, empty: unknown) => plugin.storage.setSession(key, empty).catch((e) => console.warn('[QueueEnter]', key, e));
    await clear(queueSlotSwapKey, null);
    await clear(queueSwapRequestKey, null);
    await clear(queueHeldCandidateKey, null); // FORK (2026-10-11): the previous session's
    await clear(queueReviewedInSessionKey, []); // FORK (2026-11-14): the counter's reviewed list
    // FORK (2026-11-15): … and no item has been "just reviewed" in a session that is only starting —
    // the queue widget's repeat check (widgets/queue.tsx) goes by this mark alone.
    await clear(queueLeftAfterReviewKey, null);
    const listLoaded = await plugin.storage.getSession<boolean>('inc_rem_cache_fully_loaded').catch(() => false);
    heardEntry = listLoaded ? 'complete' : 'early'; // FORK (2026-12-23)
    await enterWhole(data, visit);
    if (visit !== queueVisit) return; // FORK (2026-12-26): left or entered anew; the rest is the next entry's
    // FORK (2026-12-23, R-061): after the entry, which works on the cache as it is; the prefetch
    // recounts by itself when the cache changes (lib/queue_prefetch.ts), and the counter with it.
    void catchUpIncRemCache(plugin, 'queue entry');
    // FORK (2026-12-26): a queue without flashcards is asked for an item once, and the rescue that starts
    // (lib/queue_empty_start.ts) waits 20 to 40 s. A big folder's scope can take longer, and the queue stayed
    // on RemNote's finished screen with items due. The scope is known now: look at the screen once more.
    if (!isNativeDrillQueue(data.subQueueId) && queueRouteKind(await plugin.window.getURL()) === 'spaced' && visit === queueVisit) {
      await rescueOpenQueue(plugin, data.subQueueId);
    }
  };
  plugin.event.addListener(AppEvents.QueueEnter, undefined, onQueueEnter);
  enterOpenQueue = (subQueueId) => onQueueEnter({ subQueueId });

  // FORK (2026-08-15, found by in-app testing): run the same pre-calculation when
  // the plugin activates while the queue is ALREADY open.
  //
  // QueueEnter fires once, when RemNote opens the queue. On a hard page-load
  // straight into /flashcards — a bookmark, or a reload while reviewing — the
  // plugin is still booting at that moment, so it registers this listener after
  // the event has already gone by and never hears it. The consequences are
  // silent and total for that session: no document scope, no session caches, no
  // ` + N` counter, and GetNextCard answering from an empty prefetch, so no
  // IncRem is ever injected. Observed directly: a reload on /flashcards produced
  // no `QUEUE ENTER` line at all, and the 6-8s IncRem cache load on a large KB
  // widens the window considerably.
  //
  // Fire-and-forget and idempotent: the handler resets session state before it
  // rebuilds, so the worst case if RemNote *did* deliver the event is that the
  // pre-calculation runs twice.
  // FORK (2026-12-23, reproduced live): asked for first, before the wait below and before the
  // prefetch trackers exist. The first thing those do after a restart is to mark the item on
  // screen as seen, which writes the list anew from an empty memory: read after that, it held
  // one item, and everything else this visit had shown was served again.
  const seenBeforeRestart = plugin.storage
    .getSession<RemId[]>(seenRemInSessionKey)
    .catch((): RemId[] => []);
  void (async () => {
    try {
      // FORK (2026-11-15, R-038): the queue that is open, read from the URL (lib/queue_url.ts).
      const openAtStart = queueOfPath(await plugin.window.getURL());

      // WAIT for the IncRem cache before running, or the pre-calculation reads an
      // empty cache and produces a session with 0 due IncRems — worse than doing
      // nothing, because the counter and prefetch are then confidently wrong.
      // Verified: without this the bootstrap logged "Incremental Rem cache is
      // empty!" and "0 due IncRems" on a 2010-IncRem KB, because the cache load
      // takes 6-8s and had only just started.
      const CACHE_WAIT_MS = 45000;
      const startedAt = Date.now();
      while (Date.now() - startedAt < CACHE_WAIT_MS) {
        if (await plugin.storage.getSession<boolean>('inc_rem_cache_fully_loaded')) break;
        await new Promise((r) => setTimeout(r, 400));
      }
      // FORK (2026-12-23, review of the 87789a0 sync, each case reproduced live): the queue that is
      // open NOW, and only if it has not been entered with the list loaded. Until then this entered
      // the queue read before the wait, and nothing if there was none:
      // - another queue opened during the wait was overwritten with the first one (a document's
      //   queue got the whole knowledge base's Incremental Rems and counter);
      // - a queue opened from an ordinary page during the wait ran its entry on an empty list and
      //   was never looked at again: without flashcards it stayed on RemNote's finished screen.
      const url = await plugin.window.getURL();
      const openQueue = queueOfPath(url);
      if (!openQueue.inQueue || heardEntry === 'complete') return;
      const visit = ++queueVisit; // FORK (2026-12-25)
      queueEnteredAt = Date.now(); // FORK (2026-12-26)
      queueEntered = openQueue.subQueueId ?? ''; // FORK (2026-12-28)
      const loaded = await plugin.storage.getSession<boolean>('inc_rem_cache_fully_loaded');
      if (!loaded) {
        console.warn(
          '[QueueEnter] activation bootstrap: IncRem cache still not loaded after ' +
            `${CACHE_WAIT_MS}ms — running anyway, the counter may read low.`
        );
      }
      console.log(
        `[QueueEnter] activation bootstrap: entering the open queue (${openQueue.subQueueId ?? 'daily'}) — ` +
          (heardEntry === 'none' ? 'its event was missed' : 'it was opened before the Incremental Rems were loaded') +
          `; waited ${Date.now() - startedAt}ms for the cache.`
      );
      // FORK (2026-10-11, review, reproduced live): runQueueEnter empties the session's seen
      // list, but this session has already shown items, and none of them may be served again
      // (Deviation 15's restart residue): every one in the list as it stood, the one on screen
      // now, and the one RemNote holds for its next slot. Reproduced: after a restart the held
      // item came twice in a row, and an item shown before the restart came back. (What Another
      // set aside is not in the list and may come back; lib/queue_prefetch.ts, setAside.)
      // (10297b3 sync) All of them are read BEFORE queue entry re-runs and handed to it, because
      // upstream now primes the prefetch mid-handler — see restoreShown on runQueueEnter. None
      // of these keys is written by runQueueEnter itself.
      // (2026-12-23) Only for the visit they belong to: a queue opened since is a new one, and
      // runQueueEnter carries over by itself what that has shown.
      const shown: RemId[] = [];
      if (heardEntry === 'none' && openAtStart.inQueue && openAtStart.subQueueId === openQueue.subQueueId) {
        shown.push(...((await seenBeforeRestart) || []));
        // (2026-12-30) What RemNote holds now, and null when it holds a flashcard (callbacks.ts, `finish`). One that Another
        // had set aside before counts as well: it comes next, and must not be drawn a second time.
        const held = await plugin.storage.getSession<RemId | null>(queueHeldCandidateKey);
        if (held) shown.push(held);
        if ((await plugin.queue.getCurrentQueueScreenType()) === QueueItemType.Plugin) {
          const onScreen = await plugin.storage.getSession<RemId>(currentIncRemKey);
          if (onScreen) shown.push(onScreen);
        }
      }
      // FORK (2026-11-15, R-038, reproduced live): the document's queue, not the whole knowledge
      // base. With `subQueueId: undefined` a page reload or plugin restart inside a document's
      // queue set no document scope: the counter showed the whole knowledge base's numbers,
      // Incremental Rems from outside the document were served in it, and a document with no
      // flashcards stayed on RemNote's finished screen (the empty-queue rescue waits for a
      // prefetch primed for ITS queue).
      await enterWhole({ subQueueId: openQueue.subQueueId }, visit, shown);
      // FORK (2026-12-25, reproduced live): the queue was left meanwhile, or opened again. What the
      // old visit had shown was marked in the new one here, which then never served it.
      if (visit !== queueVisit) return;
      // Again afterwards: idempotent, and it covers a run in which neither prime was reached.
      if (shown.length) markShownThisSession(plugin, shown);
      // FORK (2026-12-23, R-066): RemNote may be on its finished screen by now, with these items due.
      if (queueRouteKind(url) === 'spaced') await rescueOpenQueue(plugin, openQueue.subQueueId);
    } catch (err) {
      console.error('[QueueEnter] activation bootstrap failed', err);
    }
  })();
}

// Shared Set for coordinating between QueueCompleteCard and GlobalRemChanged listeners
// to avoid duplicate processing
const recentlyProcessedCards = new Set<string>();

/**
 * Record one rated card in the Flashcard History sidebar's list for the current KB.
 *
 * Three events feed that list — normal completion, cluster cards and drill cards,
 * the latter two because QueueCompleteCard does not fire for them — and they used
 * to carry three copies of this logic. They now differ only in what they can hand
 * over. Writes go through the shard helpers, which cap the entry count, truncate
 * the preview text and enforce a byte budget, so a write can no longer be rejected
 * for exceeding RemNote's per-item ceiling.
 */
async function recordFlashcardHistory(
  plugin: ReactRNPlugin,
  args: {
    remId?: RemId;
    cardId: string;
    /** Already-loaded rem, when the caller has one; otherwise it is looked up,
     *  but only if the entry actually needs writing. */
    rem?: PluginRem | null;
    kbId?: string;
    score?: QueueInteractionScore;
    /** Names the caller in the error log. */
    context: string;
  }
): Promise<void> {
  try {
    const kbId = args.kbId ?? (await plugin.kb.getCurrentKnowledgeBaseData())?._id;

    await prependHistoryEntry(plugin, flashcardHistorySpec, kbId, args.cardId, async () => {
      const rem = args.rem ?? (args.remId ? await plugin.rem.findOne(args.remId) : undefined);

      let text = '';
      try {
        const frontRaw = rem?.text ? await safeRemTextToString(plugin, rem.text) : '';
        const backRaw = rem?.backText ? await safeRemTextToString(plugin, rem.backText) : '';
        const front = typeof frontRaw === 'string' && frontRaw !== 'Untitled' ? frontRaw : '';
        const back = typeof backRaw === 'string' && backRaw !== 'Untitled' ? backRaw : '';
        // The limit is on the combined preview. writeHistoryShard applies it again,
        // so this is belt and braces rather than the only guard.
        text = `${front} ${back}`.trim().substring(0, flashcardHistoryTextLimit);
      } catch (error) {
        console.warn('Error parsing Rem text for flashcard history:', error);
        text = '[Complex Media Rem]';
      }

      return {
        remId: args.remId as RemId,
        cardId: args.cardId,
        time: Date.now(),
        kbId,
        text,
        _v: 1,
        score: args.score,
      };
    });
  } catch (error) {
    console.error(`Failed to record flashcard history for ${args.context}:`, error);
  }
}

/**
 * Hooks into card completion events to keep the card priority cache fresh in full-performance mode.
 *
 * @param plugin Plugin instance for card/rem lookups and settings access.
 */
export function registerQueueCompleteCardListener(plugin: ReactRNPlugin) {
  plugin.event.addListener(
    AppEvents.QueueCompleteCard,
    undefined,
    async (data: { cardId: RemId; score?: QueueInteractionScore }) => {
      if (!data || !data.cardId) {
        return;
      }
      // Regular-queue Mastery Drill and Learn New: let a skip reach the bridge before this work.
      await deferDuringNativeDrill();
      await deferDuringLearnNew();

      const card = await plugin.card.findOne(data.cardId);
      const remId = card?.remId;
      const rem = remId ? await plugin.rem.findOne(remId) : null;

      // Resolve score: data.score is optional in the RemNote API and is not always
      // populated. When missing, fall back to the card's latest repetition history
      // entry — the same reliable approach used by the cluster and drill paths.
      let score = data.score;
      if (score === undefined && card?.repetitionHistory && card.repetitionHistory.length > 0) {
        const lastEntry = card.repetitionHistory[card.repetitionHistory.length - 1];
        if (lastEntry?.score !== undefined && lastEntry.score !== QueueInteractionScore.TOO_EARLY) {
          score = lastEntry.score;
        }
      }

      // data.cardId is always the card rated. Do NOT refine it with clusterVisibleCardId:
      // Card Cluster ratings never reach this event (findings/QUEUE_AND_PRACTICE.md; they
      // are read back in lib/cluster_rating_readback), and by the time this runs the
      // widget may already have broadcast the NEXT card, which can be a sibling cloze of
      // the same Rem. That sent ratings, and drill entries, to a card never rated.
      await applyCardRating(plugin, { cardId: data.cardId, remId, rem, score, context: 'entry' });
    }
  );
}

/**
 * What one rating changes on our side, however we learned of it: QueueCompleteCard, or the
 * card's history for a Card Cluster (lib/cluster_rating_readback).
 */
async function applyCardRating(
  plugin: ReactRNPlugin,
  args: {
    cardId: string;
    remId?: RemId;
    rem?: PluginRem | null;
    score?: QueueInteractionScore;
    /** When the rating was made, if it is being applied after the fact. */
    ratedAt?: number;
    /** False once the queue closed: the session's seen list was already saved and reset. */
    queueOpen?: boolean;
    /** False when another path keeps the drill list for this card. */
    updateDrill?: boolean;
    context: string;
  }
): Promise<void> {
  const { cardId, remId, rem, score, ratedAt, queueOpen = true, updateDrill = true, context } = args;

  // Flashcard History: record the completed card for the sidebar widget.
  // This block runs unconditionally (regardless of Light Mode) so the history
  // sidebar always receives entries with a score badge.
  await recordFlashcardHistory(plugin, { remId, cardId, rem, score, context });

  // --- Light Mode gate: priority cache and shield updates only ---
  if (!(await shouldUseLightMode(plugin))) {
    if (remId) {
      recentlyProcessedCards.add(remId);
      setTimeout(() => recentlyProcessedCards.delete(remId), CARD_PROCESSING_DEBOUNCE_MS);

      // console.log('LISTENER: Calling LIGHT updateCardPriorityCache...');
      updateCardPriorityCacheAfterRating(plugin, remId);

      if (queueOpen) {
        // Mark card as seen for this session (used by Shield)
        const seenCards = (await plugin.storage.getSession<string[]>(seenCardInSessionKey)) || [];
        if (!seenCards.includes(remId)) {
          await plugin.storage.setSession(seenCardInSessionKey, [...seenCards, remId]);
        }

        // Keep session cache in sync so Shield updates immediately
        const sessionCache = await plugin.storage.getSession<QueueSessionCache>(queueSessionCacheKey);
        if (sessionCache) {
          const updatedCache: QueueSessionCache = {
            ...sessionCache,
            dueCardsInKB: sessionCache.dueCardsInKB.filter((c) => c.remId !== remId),
            dueCardsInScope: sessionCache.dueCardsInScope.filter((c) => c.remId !== remId),
          };
          await plugin.storage.setSession(queueSessionCacheKey, updatedCache);
        }
      }
    }
  }

  // Mastery Drill: add AGAIN/HARD cards, remove on GOOD+.
  // Runs unconditionally (not gated by Light Mode).
  // Gated by the 'enable-mastery-drill' setting.
  if (updateDrill && score !== undefined && remId) {
    const masteryDrillEnabled = await getIESetting(plugin, enableMasteryDrillId);
    if (masteryDrillEnabled) {
      try {
        const kbData = await plugin.kb.getCurrentKnowledgeBaseData();
        const currentKbId = kbData?._id;
        type FinalDrillItem = FinalDrillEntry;
        const finalDrillIds =
          ((await plugin.storage.getSynced('finalDrillIds')) as FinalDrillItem[]) || [];
        const getCardId = (item: FinalDrillItem) =>
          typeof item === 'string' ? item : item.cardId;

        if (score === QueueInteractionScore.AGAIN || score === QueueInteractionScore.HARD) {
          // Re-adding restarts the cooling of a card that was already in the drill. A card
          // the Priority Cap keeps out (null entry) leaves the drill instead.
          const entry = await buildDrillEntry(plugin, cardId, currentKbId, score, ratedAt);
          const others = finalDrillIds.filter((item) => getCardId(item) !== cardId);
          if (entry || others.length !== finalDrillIds.length) {
            await plugin.storage.setSynced('finalDrillIds', entry ? [...others, entry] : others);
          }
        } else if (score >= QueueInteractionScore.GOOD) {
          const filtered = finalDrillIds.filter((item) => getCardId(item) !== cardId);
          if (filtered.length !== finalDrillIds.length) {
            await plugin.storage.setSynced('finalDrillIds', filtered);
          }
        }
      } catch (error) {
        console.error('Failed to update Mastery Drill list:', error);
      }
    }
  }
}

function registerClusterRatings(plugin: ReactRNPlugin) {
  registerClusterRatingReadback(plugin, async ({ cardId, remId, rem, rating, drillHandledElsewhere, queueOpen }) => {
    await applyCardRating(plugin, {
      cardId,
      remId,
      rem,
      score: rating.score,
      ratedAt: rating.date,
      queueOpen,
      updateDrill: !drillHandledElsewhere,
      context: 'cluster card',
    });
    await recordRatingWithoutEvent(plugin, cardId, rating.score, rating.responseTime ?? 0);
    noteCoolingRating(plugin, cardId, rating.score);
  });
}

/**
 * Registers a debounced handler for the global Rem change stream: ignores updates fired while
 * the user is in the queue or running in Light mode, then auto-assigns priorities (if missing)
 * and refreshes the priority cache for the changed Rem.
 * 
 * Also detects when an Incremental powerup is manually removed and transfers history to dismissed.
 *
 * @param plugin Plugin instance for storage, settings, and Rem lookups.
 */
export function registerGlobalRemChangedListener(
  plugin: ReactRNPlugin,
  opts?: { superLight?: boolean }
) {
  const superLight = !!opts?.superLight;
  // Per-remId debounce timers: prevents cross-rem timer stomping during
  // search/navigation bursts where many different remIds fire in rapid succession.
  const remChangeDebounceTimers = new Map<string, ReturnType<typeof setTimeout>>();

  // FORK (2026-11-15, review 3 #3): changes seen while a plugin job suppresses this listener,
  // to be checked once it is over. A hand edit of an Incremental Rem's visible Priority, Next
  // Rep Date or Rotation row changes the property CHILD, and the only thing that told the
  // warm-start cache was the parent mark below the suppression return — so an edit made while
  // a job ran (or for the rest of the session, after a flag left stuck) was served from the
  // stored copy at the next start. Looking up each child during the job would add a bridge
  // call to every event the suppression exists to skip; they are looked up afterwards instead.
  const suppressedChildIds = new Set<RemId>();
  // FORK (2026-12-26): and the Incremental Rems among them. One may have lost its tag by hand while the job
  // ran, and moving its history to the Dismissed tag is this listener's work. Passed over, the only copy was
  // the plugin's list, and the next catch-up pass dropped it from there.
  const suppressedIncRemIds = new Set<RemId>();
  const SUPPRESSED_CHILD_CAP = 1000;
  let suppressedDrainTimer: ReturnType<typeof setTimeout> | null = null;
  const noteSuppressed = (remId: RemId) => {
    const known = isKnownIncRemId(remId);
    if (known === undefined || (known === false && !FORK_FEATURES.warmStartCache)) return;
    const list = known ? suppressedIncRemIds : suppressedChildIds;
    if (list.size >= SUPPRESSED_CHILD_CAP) return;
    list.add(remId);
    if (!suppressedDrainTimer) suppressedDrainTimer = setTimeout(() => void drainSuppressedChildren(), 3000);
  };
  /** Resolves with false when another job has begun and some are left for after it. */
  const lookForLostTags = async (): Promise<boolean> => {
    if (suppressedIncRemIds.size === 0) return true;
    const tagged = await (await plugin.powerup.getPowerupByCode(powerupCode))?.taggedRem();
    const taggedIds = new Set((tagged ?? []).map((rem) => rem._id));
    for (const id of Array.from(suppressedIncRemIds)) {
      if (!taggedIds.has(id)) {
        if (await isOperationSuppressed(plugin)) return false;
        const rem = await plugin.rem.findOne(id);
        if (!rem || !(await rem.hasPowerup(powerupCode))) { // asked itself: a list RemNote cut short proves nothing
          if (rem) await keepHistoryOfUntagged(plugin, rem);
          await dropIncRemFromCache(plugin, id);
          seenWithoutTag.delete(id);
        }
      } else if (seenWithoutTag.has(id)) {
        // FORK (2026-12-31): taken off and typed again while the job ran. The tag is an empty one.
        const rem = await plugin.rem.findOne(id);
        const now = rem && (await getIncrementalRemFromRem(plugin, rem));
        if (now && !now.history?.length) fillInAgain(id);
        seenWithoutTag.delete(id);
      }
      suppressedIncRemIds.delete(id);
    }
    return true;
  };
  /**
   * FORK (2026-12-31): the Rems of the list that were seen without their tag. Only of these is an empty tag one put on again
   * by hand. An Opt+X taken back passes through the same state one step before its end, and a dismissal made on another
   * device can arrive in it (the values gone, the tag not yet): filled in then, everything stood there again, and a Rem that
   * was finished came back.
   */
  const seenWithoutTag = new Set<RemId>();
  /** The plugin's list still has what stood on it (lib/hand_tagged.ts, takeUpDismissedHistory). */
  const fillInAgain = (id: RemId) => {
    forgetHandTagged(id); // filled in once in this session already: a new start all the same
    noteHandTagged(plugin, id);
  };
  /** The Rem's entry in the plugin's list. */
  const listedNow = async (id: RemId) =>
    ((await plugin.storage.getSession<IncrementalRem[]>(allIncrementalRemKey)) || []).find((entry) => entry.remId === id);
  /**
   * FORK (2026-12-31, reproduced live): the list says what the Rem says. An undo, a redo or a value typed into a row changes the
   * Rem alone, and the list heard of it at its next pass, up to five minutes later. When the tag was taken off by hand in that
   * time, what the list said was kept: a review that had been taken back, the old Rotation.
   */
  const bringListUpToDate = async (rem: PluginRem, seen: IncrementalRem | undefined, now: IncrementalRem) => {
    if (isKnownIncRemId(rem._id) === undefined || !now.history?.length) return; // no list yet; an empty tag says nothing
    const today = new Date().setHours(0, 0, 0, 0);
    if (seen && sameEntry(seen, now, today)) return;
    // The list first and then the Rem: whatever stands on the list by now had been written to the Rem before.
    const listed = await listedNow(rem._id);
    const fresh = await getIncrementalRemFromRem(plugin, rem);
    if (!fresh?.history?.length || (listed && sameEntry(listed, fresh, today))) return;
    await updateIncrementalRemCache(plugin, fresh);
  };
  /** A value typed into a property row of an Incremental Rem: marked for the next start, and on the list once the typing rests. */
  const rowTimers = new Map<RemId, ReturnType<typeof setTimeout>>();
  const noteRowChanged = (incRemId: RemId) => {
    markIncRemDirty(plugin, incRemId);
    if (superLight) return;
    clearTimeout(rowTimers.get(incRemId));
    rowTimers.set(incRemId, setTimeout(async () => {
      rowTimers.delete(incRemId);
      try {
        if (await isOperationSuppressed(plugin)) return; // the job writes the list itself
        const listed = await listedNow(incRemId);
        const rem = listed && (await plugin.rem.findOne(incRemId));
        const now = rem && (await getIncrementalRemFromRem(plugin, rem));
        if (!now || !listed) return;
        // Not the date: whether it was changed by hand is found out below, by what the list still says.
        if (now.priority === listed.priority && (now.rotation ?? '') === (listed.rotation ?? '')) return;
        await updateIncrementalRemCache(plugin, {
          remId: incRemId, priority: now.priority, prioritySource: now.prioritySource, rotation: now.rotation,
        });
      } catch (e) {
        console.warn('[GlobalRemChanged] a row was changed; the list follows at its next pass', incRemId, e);
      }
    }, 300));
  };
  /** A Rem that carries the tag and no history. */
  const noteTagged = async (rem: PluginRem) => {
    // (2026-12-30, reproduced live) Filled in once in this session, dismissed, and tagged by hand again: the Dismissed tag
    // says that it is a new start. The plugin's own dismissals take a Rem off its list before this listener looks at it,
    // so nothing else did: the Rem stayed empty, with both tags.
    if (await rem.hasPowerup(dismissedPowerupCode)) forgetHandTagged(rem._id);
    noteHandTagged(plugin, rem._id);
  };
  const drainSuppressedChildren = async () => {
    suppressedDrainTimer = null;
    if (await isOperationSuppressed(plugin)) {
      suppressedDrainTimer = setTimeout(() => void drainSuppressedChildren(), 3000);
      return;
    }
    // What fails here is left to the catch-up pass (these Rems are marked).
    const done = await lookForLostTags().catch((e) => (console.warn('[GlobalRemChanged] looking for lost tags failed', e), true));
    if (!done && !suppressedDrainTimer) suppressedDrainTimer = setTimeout(() => void drainSuppressedChildren(), 3000);
    const ids = Array.from(suppressedChildIds);
    suppressedChildIds.clear();
    for (const id of ids) {
      try {
        const child = await plugin.rem.findOne(id);
        if (child?.parent && isKnownIncRemId(child.parent) && isPropertyRow(child)) noteRowChanged(child.parent);
        // FORK (2026-12-23): or a Rem tagged by hand meanwhile (below).
        if (child && isKnownIncRemId(id) === false && (await child.hasPowerup(powerupCode))) await noteTagged(child);
      } catch {
        // gone, or unreadable: nothing to mark
      }
    }
  };

  // Store captured history per remId (captured before debounce to avoid race condition)
  // Key: remId, Value: cloned history array
  const pendingHistoryMap = new Map<string, IncrementalRep[]>();

  // Store captured nextRepDate per remId (for manual date reset detection)
  const pendingNextRepDateMap = new Map<string, number>();

  // The Rems a priority popup flagged as saved by hand ('manual_priority_pending_rems'),
  // mirrored here so the early exit below can tell, without a call, whether the Rem
  // it is leaving has a flag to clear. Re-read only when the list itself changes.
  let manualFlagged = new Set<string>();
  plugin.track(async (rp) => {
    manualFlagged = new Set(
      (await rp.storage.getSession<string[]>('manual_priority_pending_rems')) || []
    );
  });
  const clearManualFlag = async (remId: string) => {
    if (!manualFlagged.has(remId)) return;
    const flagged = (await plugin.storage.getSession<string[]>('manual_priority_pending_rems')) || [];
    if (flagged.includes(remId)) {
      await plugin.storage.setSession(
        'manual_priority_pending_rems',
        flagged.filter((id) => id !== remId)
      );
    }
  };

  plugin.event.addListener(
    AppEvents.GlobalRemChanged,
    undefined,
    async (data) => {
      // Raw event tape for the debug widget's dirty-set probe. Recorded here, at
      // the very top, BEFORE the plugin_operation_active early return and before
      // the debounce below — the probe's question is which remIds this event
      // actually reports for a hand edit (the tagged rem, its property child, or
      // both), and anything filtered downstream would answer a different one.
      //
      // Costs no IPC per event: recordRemChangeEvent pushes to a module-level
      // ring buffer and flushes to session storage on a time throttle, so this
      // hot path (which is known to fire in the thousands) pays an array push.
      //
      // Super Light Mode: nothing below concerns a card being reviewed, and a
      // rating fires this event for the practised document and its decks. With a
      // queue open the listener ends here, before any call to RemNote.
      if (superLight) {
        if (superLightQueueOpen) return;
      } else if (FORK_FEATURES.debugTools) { // FORK (2026-12-28): its one reader, the debug window, is off
        recordRemChangeEvent(plugin, data.remId);
      }

      // The IncRem store's dirty set (lib/incremental_rem/persistence.ts): the next
      // startup re-reads this IncRem instead of serving it from the stored copy.
      // Above the suppression return, so batch jobs' writes are recorded too. Free:
      // a Set lookup and a Set add. Before the first load (undefined) every id is
      // marked, which is harmless — the next load only looks at tagged Rems.
      // FORK (2026-12-31): not stored, the Rem's own `updatedAt` tells it (persistence.ts); a value in a row, below, is.
      if (isKnownIncRemId(data.remId) !== false) markIncRemDirty(plugin, data.remId, { stored: false });

      // FORK (2026-12-31): asked at once, a tag can be back before the wait below is over.
      if (isKnownIncRemId(data.remId)) {
        const own = await plugin.rem.findOne(data.remId);
        if (own && !(await own.hasPowerup(powerupCode))) seenWithoutTag.add(data.remId);
      }

      // Still exactly one session read; the value may be `true` (a short batch
      // that clears itself in a finally) or a deadline written by a long or
      // interruptible job. See lib/operation_suppression.ts for why a job that
      // can be killed mid-flight must not leave a bare `true` behind.
      const isBatchActive = await isOperationSuppressed(plugin);
      if (isBatchActive) {
        // FORK (2026-11-15, review 3 #3): a change to something that is not an Incremental Rem
        // may be one of its property rows, and one to an Incremental Rem the end of its tag
        // (2026-12-26) — checked when the job is over (see above).
        noteSuppressed(data.remId);
        return;
      }

      const existingTimer = remChangeDebounceTimers.get(data.remId);
      if (existingTimer) clearTimeout(existingTimer);

      const rem = await plugin.rem.findOne(data.remId);
      if (!rem) return;

      // A hand edit of an IncRem's visible Priority or Next Rep Date row changes the
      // property CHILD, leaving the IncRem's own updatedAt untouched: mark the parent.
      // FORK (2026-12-31): for such a row alone, not for every line typed under the Rem.
      if (rem.parent && isKnownIncRemId(rem.parent) && isPropertyRow(rem)) noteRowChanged(rem.parent);

      // IMPORTANT: Capture history NOW, before debounce
      //
      // History capture strategy: We prioritize the session cache (allIncrementalRemKey)
      // because when removePowerup() is called, the GlobalRemChanged event fires AFTER
      // the powerup and all its slots are already deleted. Reading from the rem's powerup
      // slots would fail in that case. The session cache still holds the old data.
      //
      // We fall back to direct rem read for cases where the session cache hasn't been
      // populated yet (e.g., Light Mode or before first queue entry).
      let capturedHistory: IncrementalRep[] | null = null;

      // Primary: read from session cache (immune to powerup removal timing).
      //
      // Gated on the known-IncRem index, because this listener fires for EVERY
      // rem edit in the knowledge base — thousands of times a session — and this
      // read pulls the entire cache (7.99MB measured) across the bridge just to
      // pluck one entry out of it. It sits above the debounce and above the
      // recentlyProcessedCards guard further down, so nothing else was sparing
      // it. On a KB where a small fraction of rems are incremental, skipping it
      // for the rest removes almost all of that traffic.
      //
      // `isKnownIncRemId` returns undefined in realms that never ran a full
      // cache load, in which case we read as before. A `false` means the rem was
      // not incremental as of the last load: the lookup below would have missed
      // anyway, so skipping is behaviour-preserving — and the direct-rem
      // fallback immediately after still covers a rem that became incremental
      // since (which, being new, has no history in the cache to recover either).
      const knownIncremental = isKnownIncRemId(data.remId);
      // Super Light Mode has no cache: the Rems remembered in this session stand in
      // for it (see superLightRecentIncRems).
      const allIncRems =
        superLight || knownIncremental === false
          ? []
          : (await plugin.storage.getSession<IncrementalRem[]>(allIncrementalRemKey)) || [];
      const cachedIncRem = superLight
        ? superLightRecentIncRems.get(data.remId)
        : allIncRems.find(r => r.remId === data.remId);

      if (cachedIncRem && cachedIncRem.history && cachedIncRem.history.length > 0) {
        capturedHistory = [...cachedIncRem.history];
      }

      // Fallback: read directly from rem (works when powerup is still present)
      const currentIncRem = !capturedHistory ? await getIncrementalRemFromRem(plugin, rem) : null;

      if (!capturedHistory && currentIncRem && currentIncRem.history && currentIncRem.history.length > 0) {
        capturedHistory = [...currentIncRem.history];
      }

      // FORK (2026-12-23, owner request): a pasted #[[Incremental]] gives a Rem the tag and nothing
      // else. It gets its priority, rotation and dates in a moment (lib/hand_tagged.ts).
      if (!superLight && currentIncRem && !capturedHistory) await noteTagged(rem);

      // Light and Super Light Mode: not an Incremental Rem, none cached or remembered,
      // and no earlier change to it waiting below (a tag just removed arrives here
      // looking exactly like this, hence the last two checks). Everything past this
      // point either concerns an Incremental Rem or keeps the card-priority cache,
      // which these modes do not have, so an ordinary edit ends after the three reads
      // above. In Light Mode it used to go on through the debounce: seven more calls
      // per edited Rem, to conclude nothing.
      if (
        (superLight || lightModeIfKnown() === true) &&
        !cachedIncRem &&
        !currentIncRem &&
        !existingTimer &&
        !pendingHistoryMap.has(data.remId)
      ) {
        void clearManualFlag(data.remId).catch(() => {});
        return;
      }

      if (capturedHistory && capturedHistory.length > 0) {
        pendingHistoryMap.set(data.remId, capturedHistory);
      }

      // Also capture nextRepDate for manual date reset detection
      // (only relevant when powerup is still present, so direct rem read is fine)
      //
      // IMPORTANT: normalize to start-of-day. The cached nextRepDate may be a raw
      // epoch (Date.now() + interval * 86400000) with sub-day precision, while
      // getIncrementalRemFromRem resolves the Daily Document reference via
      // dayjs('YYYY-MM-DD') → midnight-aligned timestamp. Without normalizing,
      // the same calendar day produces different millisecond values → false-positive
      // "manual date reset" on every GlobalRemChanged (e.g. when creating a cloze).
      if (!currentIncRem && !capturedHistory) {
        // Skip nextRepDate capture — powerup is gone, this was a removal event
      } else {
        const incRemForDate = currentIncRem || (cachedIncRem as any);
        if (incRemForDate && incRemForDate.nextRepDate) {
          if (!pendingNextRepDateMap.has(data.remId)) {
            pendingNextRepDateMap.set(data.remId, dayjs(incRemForDate.nextRepDate).startOf('day').valueOf());
          }
        }
      }

      const debounceTimer = setTimeout(async () => {
        remChangeDebounceTimers.delete(data.remId);
        // Re-check suppression flag — the event may have been enqueued
        // before the flag was set, but fires inside a batch operation.
        const isBatchActiveNow = await isOperationSuppressed(plugin);
        if (isBatchActiveNow) {
          noteSuppressed(data.remId); // FORK (2026-12-26)
          pendingHistoryMap.delete(data.remId);
          pendingNextRepDateMap.delete(data.remId);
          return;
        }

        const rem = await plugin.rem.findOne(data.remId);
        if (!rem) {
          pendingHistoryMap.delete(data.remId);
          pendingNextRepDateMap.delete(data.remId);
          return;
        }

        // Check for powerup removal detection
        const hasIncremental = await rem.hasPowerup(powerupCode);
        const hasDismissed = await rem.hasPowerup(dismissedPowerupCode);

        // Use the pre-captured history for THIS remId
        const pendingHistory = pendingHistoryMap.get(data.remId);
        const hadHistoryPreCaptured = pendingHistory && pendingHistory.length > 0;

        if (!hasIncremental && hadHistoryPreCaptured) {
          // Powerup was manually removed! Transfer to dismissed
          // FORK (2026-12-28, reproduced live): also from a Rem that has the Dismissed tag as well. Upstream left that
          // alone, and the reviews made since went with the tag. Merged there, unless the plugin itself dismissed it.
          // (2026-12-31) Both ways through the one function: a single undo step, whose history can still be had once taken back.
          const entry = cachedIncRem ? ({ ...cachedIncRem, history: pendingHistory! } as IncrementalRem) : undefined;
          await keepHistoryOfUntagged(plugin, rem, pendingHistory!, entry);
        }
        if (!hasIncremental) seenWithoutTag.delete(data.remId); // FORK (2026-12-31): dealt with; tagged later, it is noted anew

        // FORK (2026-12-23, R-068, reproduced live): and it leaves the cache now, with or without a
        // history. The entry stayed until the queue reached it or RemNote restarted, so the counter
        // and the Rems Table went on counting a Rem that was no longer incremental.
        if (!superLight && !hasIncremental && isKnownIncRemId(data.remId)) {
          // (2026-12-31) Refused, the next pass takes it off; what follows here has to be done all the same.
          await dropIncRemFromCache(plugin, data.remId).catch((e) => console.warn('[GlobalRemChanged] still on the list', data.remId, e));
          forgetHandTagged(data.remId); // FORK (2026-12-26): tagged again, it is filled in again
        }

        // FORK (2026-12-31): the Rem as it is now, read once for all that follows.
        const currentIncRem = hasIncremental ? await getIncrementalRemFromRem(plugin, rem) : null;
        // FORK (2026-12-30): taken off and put on again by hand before this was noticed, the tag is an empty one, and
        // the plugin's list still has what stood on it: filled in from there (lib/hand_tagged.ts, takeUpDismissedHistory).
        const emptied = !superLight && !!hadHistoryPreCaptured && !!currentIncRem && !currentIncRem.history?.length;
        if (currentIncRem && !superLight) {
          const wasOff = seenWithoutTag.delete(data.remId); // FORK (2026-12-31): or it is an undo, or another device's
          if (emptied && wasOff) {
            // The Dismissed tag, when it is on as well, is what a Rem is filled in from: the later entries go there first.
            if (hasDismissed) await keepHistoryOfUntagged(plugin, rem, pendingHistory!, cachedIncRem as IncrementalRem | undefined);
            fillInAgain(data.remId);
          }
          // FORK (2026-12-30): an undo has brought the tag back with its history: a dismissal taken back. It was on no list,
          // so not in the queue. (2026-12-31) And the note typed for that dismissal goes back into its box.
          const back = hadHistoryPreCaptured && isKnownIncRemId(data.remId) === false;
          await bringListUpToDate(rem, cachedIncRem as IncrementalRem | undefined, currentIncRem);
          const note = back && !hasDismissed ? dismissalUndone(data.remId) : undefined;
          if (note && !(await getPendingReviewNote(plugin, data.remId))) await setPendingReviewNote(plugin, data.remId, note);
        }

        // === MANUAL DATE RESET DETECTION ===
        // Only check if still an incremental rem (powerup not removed)
        if (hasIncremental && !hasDismissed) {
          const oldNextRepDate = pendingNextRepDateMap.get(data.remId);

          if (oldNextRepDate !== undefined) {
            const currentDay = currentIncRem
              ? dayjs(currentIncRem.nextRepDate).startOf('day').valueOf()
              : undefined;
            if (currentIncRem && !emptied && currentDay !== oldNextRepDate) {
              // Every plugin write of the date (updateSRSDataForRem) stamps the
              // same date as nextRepMs on the newest history entry; editing the
              // date chip by hand changes only the reference. So a stamp on the
              // current day means the plugin moved it. Unlike the session flag
              // below, this does not depend on a 3s timer outlasting the
              // debounce — under load the debounce ran after the flag had
              // cleared and logged the plugin's own write as a manual reset.
              const history = currentIncRem.history || [];
              const newest = history[history.length - 1];
              const lastStamp = newest?.nextRepMs;
              const pluginWroteThisDate =
                typeof lastStamp === 'number' && dayjs(lastStamp).startOf('day').valueOf() === currentDay;
              // FORK (2026-12-31, reproduced live): taken back with Cmd+Z, and not changed by hand. An entry that the list
              // knows has gone from the Rem; or only the date is back, on the day its newest entry had moved it from.
              // A Skip to another day has no entry of its own: where it moved the Rem from is noted beside it.
              const stands = new Set(history.map((entry) => entry.date));
              const isBackOn = (day: unknown) => typeof day === 'number' && dayjs(day).startOf('day').valueOf() === currentDay;
              const takenBack =
                !!pendingHistory?.some((entry) => !stands.has(entry.date)) ||
                isBackOn(newest?.scheduled) ||
                isBackOn(await plugin.storage.getSession<number>(skippedAwayFromKey(data.remId)));

              // Check if this change was made by the plugin using a session flag.
              //
              // FORK (2026-08-15, review §2.6): expire the flag at the READ site. Its
              // only clearer is a setTimeout living in the writing context, which the
              // Open-Editor / Ctrl+G / reschedule paths destroy before it fires — so
              // the flag could stick true for the whole session and silently disable
              // manual-date-reset detection from then on. scheduler.ts now stamps
              // when it was raised; anything older than the 3s it was meant to last
              // (plus headroom) is treated as stale.
              const PLUGIN_SRS_FLAG_MAX_AGE_MS = 5000;
              const rawPluginIsUpdating = await plugin.storage.getSession<boolean>(
                'plugin_updating_srs_data'
              );
              const pluginUpdatingAt = await plugin.storage.getSession<number>(
                'plugin_updating_srs_data_at'
              );
              const pluginFlagIsLive =
                !!rawPluginIsUpdating &&
                (typeof pluginUpdatingAt !== 'number' ||
                  Date.now() - pluginUpdatingAt < PLUGIN_SRS_FLAG_MAX_AGE_MS);
              if (rawPluginIsUpdating && !pluginFlagIsLive) {
                console.warn('[GlobalRemChanged] clearing stale plugin_updating_srs_data flag');
                await plugin.storage.setSession('plugin_updating_srs_data', false);
              }
              // Upstream's stamp check (10297b3) OR the fork's expiring flag.
              const pluginIsUpdating = pluginWroteThisDate || pluginFlagIsLive || takenBack; // FORK (2026-12-31): the last

              if (!pluginIsUpdating) {
                // Date was changed manually! Add manualDateReset event
                console.log('[GlobalRemChanged] Manual date reset detected:', {
                  remId: data.remId,
                  oldDate: new Date(oldNextRepDate).toLocaleDateString(),
                  newDate: new Date(currentIncRem.nextRepDate).toLocaleDateString()
                });

                // Calculate the new interval in days
                const intervalDays = Math.round((currentIncRem.nextRepDate - Date.now()) / (1000 * 60 * 60 * 24));

                // Add manualDateReset event to history. Stamp nextRepMs with the user's
                // new date so the read-time fallback stays in sync if they ever edit the
                // chip to a date whose daily doc doesn't round-trip its 'Date' property.
                const newHistoryEntry: IncrementalRep = {
                  date: Date.now(),
                  scheduled: oldNextRepDate,
                  interval: Math.max(0, intervalDays),
                  eventType: 'manualDateReset' as const,
                  nextRepMs: currentIncRem.nextRepDate,
                };

                const updatedHistory: IncrementalRep[] = [
                  ...(currentIncRem.history || []),
                  newHistoryEntry,
                ];

                // IMPORTANT: Set the suppression flag BEFORE writing the history property.
                // Writing repHistorySlotCode fires a new GlobalRemChanged for this same rem.
                // Without this flag, that new event passes all guards and triggers another
                // "manual date reset" detection → infinite loop.
                // We use the same flag + delayed-clear pattern as updateSRSDataForRem so that
                // the existing guard at line ~571 suppresses the follow-up event.
                await plugin.storage.setSession('plugin_updating_srs_data', true);

                // Update just the history slot (date already changed by user)
                await rem.setPowerupProperty(powerupCode, repHistorySlotCode, [JSON.stringify(updatedHistory)]);
                console.log('[GlobalRemChanged] Added manualDateReset event to history');

                // Update the in-memory IncRem cache so any subsequent event pre-captures
                // the correct (new) history/date and doesn't see stale baseline values.
                const { updateIncrementalRemCache } = await import('../lib/incremental_rem/cache');
                await updateIncrementalRemCache(plugin, { ...currentIncRem, history: updatedHistory });

                // Clear suppression flag after a delay longer than the debounce window (1000ms)
                // so it stays active for any follow-up GlobalRemChanged from the property write.
                setTimeout(async () => {
                  await plugin.storage.setSession('plugin_updating_srs_data', false);
                }, 3000);
              }
            }
          }
        }

        // Clear pending state for this rem
        pendingHistoryMap.delete(data.remId);
        pendingNextRepDateMap.delete(data.remId);

        if (superLight) {
          // The rest keeps the card-priority cache, which this mode does not have.
          // Remember the Rem as it is now, for the next change to it.
          if (hasIncremental && !hasDismissed) {
            rememberSuperLightIncRem(await getIncrementalRemFromRem(plugin, rem));
          } else {
            superLightRecentIncRems.delete(data.remId);
          }
          // The priority popups flag a save made by hand; used up here as below.
          const flagged = (await plugin.storage.getSession<string[]>('manual_priority_pending_rems')) || [];
          if (flagged.includes(data.remId)) {
            await plugin.storage.setSession(
              'manual_priority_pending_rems',
              flagged.filter((id) => id !== data.remId)
            );
          }
          return;
        }

        // Original logic continues below
        const inQueue = !!(await plugin.storage.getSession(currentSubQueueIdKey));

        const manualPendingRems = await plugin.storage.getSession<string[]>('manual_priority_pending_rems') || [];
        const isManualUpdate = manualPendingRems.includes(data.remId);

        if (inQueue && !isManualUpdate) {
          // Special case: if an IncRem just gained a direct card while in queue,
          // apply the IncRem's priority as 'incremental' cardPriority immediately.
          // We skip the full autoAssignCardPriority (inheritance walk + cache update)
          // to avoid disrupting the running session; the tag write alone is enough
          // for the next cache rebuild to pick up the correct value.
          // Only handles cards on the IncRem itself — cards on descendants are covered
          // by handleCardPriorityInheritance when Dismiss is clicked.
          // FORK (2026-08-15, user decision): the sharpest of the three CardPriority
          // writers — it needs no user intent at all. Editing an IncRem into a
          // flashcard during a queue session silently tagged it with the cardPriority
          // powerup for an engine this fork disables (Deviation 13), and
          // `enable-flashcard-prioritisation` does not stop it because
          // mayWriteCardPrioritySource allows the 'incremental' source unconditionally.
          // Gated alongside the two priority popups' card sections.
          if (FORK_FEATURES.cardSurface && hasIncremental) {
            try {
              const cards = await rem.getCards();
              if (cards && cards.length > 0) {
                const existingSource = await rem.getPowerupProperty('cardPriority', 'prioritySource');
                const sourceStr = typeof existingSource === 'string' ? existingSource.toLowerCase() : null;
                if (!sourceStr || sourceStr === 'default' || sourceStr === 'inherited') {
                  const incRemForPriority = cachedIncRem || await getIncrementalRemFromRem(plugin, rem);
                  if (incRemForPriority) {
                    console.log('[GlobalRemChanged] In-queue card creation on IncRem, applying cardPriority:', data.remId);
                    await setCardPriority(plugin, rem, incRemForPriority.priority, 'incremental', false, {
                      event: 'incremental',
                    });
                  }
                }
              }
            } catch (err) {
              console.error('[GlobalRemChanged] In-queue cardPriority assignment failed:', err);
            }
          }
          return;
        }

        if (isManualUpdate) {
          // console.log('LISTENER: Processing manual priority update (Queue Override).');
          // Consume the flag for this specific RemId only!
          await plugin.storage.setSession(
            'manual_priority_pending_rems',
            manualPendingRems.filter(id => id !== data.remId)
          );
        }

        if (await shouldUseLightMode(plugin)) {
          // console.log('LISTENER: (Debounced) GlobalRemChanged fired, but skipping (Light Mode).');
          return;
        }

        if (recentlyProcessedCards.has(data.remId)) {
          // console.log('LISTENER: Skipping - recently processed by QueueCompleteCard');
          return;
        }

        const cards = await rem.getCards();
        let targetPriority: number | null = null;
        let targetSource: PrioritySource | null = null;

        if (cards && cards.length > 0) {
          const existingPriority = await getCardPriority(plugin, rem);
          if (!existingPriority || existingPriority.source === 'default' || existingPriority.source === 'inherited') {
            await autoAssignCardPriority(plugin, rem);
          }
          const finalPriority = await getCardPriority(plugin, rem);
          if (finalPriority) {
            targetPriority = finalPriority.priority;
            targetSource = finalPriority.source;
          }
        }

        // Compare against existing cache to prevent useless UI rebuilds and overwrites.
        //
        // Skip entirely if this rem has no cards and no existing cache entry:
        // these are non-card rems (opened documents, search results, etc.) that fire
        // GlobalRemChanged constantly but have nothing to update in the priority cache.
        // Without this guard, `!cachedEntry` was unconditionally true for them, causing
        // thousands of false "property drift" logs and updateCardPriorityCache calls.
        if (targetPriority === null && targetSource === null) {
          // No cards on this rem — nothing to track in the card priority cache.
          return;
        }

        // A shared copy, not a read per event: each full read costs ~0.3 s of
        // main-thread time, and a bulk edit fires this for hundreds of Rems.
        const cachedEntry = (await readCardPriorityByRem(plugin)).get(data.remId);

        if (
          !cachedEntry ||
          cachedEntry.priority !== targetPriority ||
          cachedEntry.source !== targetSource
        ) {
          console.log(`[GlobalRemChanged] Detected true property drift for ${data.remId}. Triggering update.`);
          await updateCardPriorityCache(plugin, data.remId, false, undefined, { reason: 'rem-changed' });
        }

      }, REM_CHANGE_DEBOUNCE_MS);
      // Cleared again here, not only at the top: two events for the same rem
      // can both pass the top clear before either sets its timer (the
      // pre-capture above awaits in between), leaving two timers and a
      // duplicated detection. The later event's timer is the one that stays.
      const racingTimer = remChangeDebounceTimers.get(data.remId);
      if (racingTimer) clearTimeout(racingTimer);
      remChangeDebounceTimers.set(data.remId, debounceTimer);
    }
  );
}

export function registerGlobalOpenRemListener(plugin: ReactRNPlugin) {
  plugin.event.addListener(AppEvents.GlobalOpenRem, undefined, async (message) => {
    const currentRemId = message.remId as RemId;
    if (!currentRemId) return;

    // If a practice session is active and the user navigated away, finalize it.
    if (hasActiveSession()) {
      await saveCurrentSession(plugin, 'GlobalOpenRem Navigation');
    }

    const kbData = await plugin.kb.getCurrentKnowledgeBaseData();
    const currentKbId = kbData._id;

    const currentRemData = await readHistoryShard(plugin, remHistorySpec, currentKbId);
    if (currentRemData[0]?.remId === currentRemId) return;

    const rem = await plugin.rem.findOne(currentRemId);

    let text = '';
    try {
      const frontRaw = rem?.text ? await safeRemTextToString(plugin, rem.text) : '';
      const backRaw = rem?.backText ? await safeRemTextToString(plugin, rem.backText) : '';
      const front = typeof frontRaw === 'string' && frontRaw !== 'Untitled' ? frontRaw : '';
      const back = typeof backRaw === 'string' && backRaw !== 'Untitled' ? backRaw : '';
      // Capped to match the widget's own backfill: this writer had no limit at
      // all, so visiting a Rem with a long body stored the whole thing.
      text = `${front} ${back}`.trim().substring(0, remHistoryTextLimit);
    } catch (error) {
      console.warn('Error parsing Rem text for visited history:', error);
    }

    // The same rem can be revisited, so this list does not dedupe by remId the way
    // the flashcard list dedupes by cardId — each visit is its own entry.
    await writeHistoryShard(plugin, remHistorySpec, currentKbId, [
      {
        remId: currentRemId,
        time: Date.now(),
        kbId: currentKbId,
        text,
        _v: 1,
      },
      ...currentRemData,
    ]);
  });
}

/**
 * Handles Mastery Drill add/remove for cards that are presented inside the drill popup
 * but whose ratings produce no QueueCompleteCard event (cluster cards) and whose
 * clusterVisibleCardId signal is unavailable (card_info_bar is not mounted there).
 *
 * Strategy: on each QueueLoadCard (next card loaded → previous card was just rated) and on
 * QueueExit (last card in drill), check the previous card's latest repetition history entry.
 * If the entry's date is ≥ the time that card was loaded (i.e., it happened during this
 * drill presentation), update finalDrillIds accordingly.
 *
 * Gated on finalDrillActive so this only runs inside the mastery drill, not the regular queue.
 *
 * KNOWN LIMITATION — cluster siblings barely reach the drill at all.
 * prevDrillCardId comes from QueueLoadCard, which inside a cluster reports the ANCHOR and never
 * advances to the visible sibling (measured 2026-09-05: across a 4-sibling table cluster,
 * RemNote's own `queueController.currentCard.cardId` stayed pinned to the anchor while the
 * cluster component's `state.currentCompoundCardIdToTest` advanced each time). The observed
 * end-to-end behaviour, in a document sub-queue:
 *   • rate the first sibling Good and later siblings Again/Hard → nothing is added to the drill;
 *   • rate the first sibling and others Again/Hard → only the first sibling is added.
 * So this listener effectively tracks the anchor of a cluster and nothing else.
 * lib/cluster_rating_readback sights every sibling through RevealAnswer (since Nov 24 2026),
 * so it covers the siblings this listener misses.
 *
 * Left unfixed deliberately: clusters are a rare shape in a drill-eligible set, and the failure
 * mode is an under-populated drill, never a wrong rating or lost history. The matching gap on the
 * action side (Remove from Drill etc. hitting the anchor) is documented in widgets/mastery_drill.tsx.
 */
function registerDrillCardRatingListener(plugin: ReactRNPlugin) {
  let prevDrillCardId: string | undefined;
  let prevDrillCardLoadTime: number | undefined;

  const processPreviousCard = async () => {
    if (!prevDrillCardId || !prevDrillCardLoadTime) return;

    const isFinalDrillActive = await plugin.storage.getSession<boolean>('finalDrillActive');
    if (!isFinalDrillActive) return;

    const masteryDrillEnabled = await getIESetting(plugin, enableMasteryDrillId);
    if (!masteryDrillEnabled) return;

    const card = await plugin.card.findOne(prevDrillCardId);
    const history = card?.repetitionHistory;
    if (!history || history.length === 0) return;

    const lastEntry = history[history.length - 1];
    if (!lastEntry?.date || lastEntry.date < prevDrillCardLoadTime) return;
    if (lastEntry.score === QueueInteractionScore.TOO_EARLY) return;

    const score = lastEntry.score;
    const cardId = prevDrillCardId;
    const kbData = await plugin.kb.getCurrentKnowledgeBaseData();
    const currentKbId = kbData?._id;

    type FinalDrillItem = FinalDrillEntry;
    const finalDrillIds =
      ((await plugin.storage.getSynced('finalDrillIds')) as FinalDrillItem[]) || [];
    const getCardId = (item: FinalDrillItem) =>
      typeof item === 'string' ? item : item.cardId;

    if (score === QueueInteractionScore.AGAIN || score === QueueInteractionScore.HARD) {
      // A card already in the drill restarts its cooling: its answer was just revealed, so the
      // delay must run again from now rather than from when it first entered the drill.
      // A card the Priority Cap keeps out (null entry) leaves the drill instead.
      const entry = await buildDrillEntry(plugin, cardId, currentKbId, score);
      const others = finalDrillIds.filter((item) => getCardId(item) !== cardId);
      if (entry || others.length !== finalDrillIds.length) {
        await plugin.storage.setSynced('finalDrillIds', entry ? [...others, entry] : others);
      }
    } else if (score >= QueueInteractionScore.GOOD) {
      const filtered = finalDrillIds.filter((item) => getCardId(item) !== cardId);
      if (filtered.length !== finalDrillIds.length) {
        await plugin.storage.setSynced('finalDrillIds', filtered);
      }
    }

    // Flashcard History: record drill card rating (QueueCompleteCard doesn't fire in the drill popup)
    await recordFlashcardHistory(plugin, {
      remId: card?.remId,
      cardId,
      kbId: currentKbId,
      score,
      context: 'drill card',
    });
  };

  plugin.event.addListener(AppEvents.QueueLoadCard, undefined, async (data: any) => {
    await processPreviousCard();
    prevDrillCardId = data?.cardId;
    prevDrillCardLoadTime = data?.cardId ? Date.now() : undefined;
  });

  plugin.event.addListener(AppEvents.QueueExit, undefined, async () => {
    await processPreviousCard();
    prevDrillCardId = undefined;
    prevDrillCardLoadTime = undefined;
  });
}

/**
 * FORK (2026-12-23, R-061): the cache catches up with other devices at every queue entry (the QueueEnter
 * listener) and, on a computer, every few minutes while RemNote is in view — see "Catching up" in
 * lib/incremental_rem/cache.ts. Not on a phone, where the queue entry has to do.
 */
const CATCH_UP_EVERY_MS = 5 * 60_000;
function registerIncRemCatchUp(plugin: ReactRNPlugin): void {
  if (isMobileApp) return;
  let last = Date.now();
  const tick = () => {
    if (document.visibilityState === 'hidden' || Date.now() - last < CATCH_UP_EVERY_MS) return;
    last = Date.now();
    void catchUpIncRemCache(plugin, 'on the clock');
  };
  setInterval(tick, 30_000);
  document.addEventListener('visibilitychange', tick); // back in view after a longer absence
}

export function registerEventListeners(
  plugin: ReactRNPlugin,
  resetSessionItemCounter: ResetSessionItemCounter,
  opts?: { superLight?: boolean }
) {
  // First, so the turn is bumped before any other queue listener awaits.
  registerQueueTurnTracking(plugin);
  registerQueueItemTracking(plugin); // FORK (2026-12-23, R-029): what the queue commands act on
  registerQueueWordsTracking(plugin); // FORK (2026-12-23, R-036): the words selected in the queue, for Opt+X
  if (!opts?.superLight) registerIncRemCatchUp(plugin); // FORK (2026-12-23, R-061)

  if (opts?.superLight) {
    // Super Light Mode (lib/super_light.ts): the queue is flashcards only, with no
    // cache behind it. Left out: the full QueueEnter/QueueExit work, cooling in
    // queues (off in Light Mode already), the IncRem "Next" dashboard refocus and
    // the tag-subtree stylesheet, which reads every descendant of the open panes.
    // FORK (Deviation 13): off with superLightMode; each listener keeps its own switch, as below.
    registerSuperLightQueueListeners(plugin);
    registerURLChangeListener(plugin, resetSessionItemCounter);
    // Per-card records: Flashcard History, the Mastery Drill list, the session.
    registerQueueCompleteCardListener(plugin);
    if (FORK_FEATURES.cardSurface) registerClusterRatings(plugin);
    if (FORK_FEATURES.sessionAnalytics) registerQueueSessionTracking(plugin);
    registerDrillCardRatingListener(plugin);
    registerNativeDrillListeners(plugin);
    if (FORK_FEATURES.flashcardQueueExtras) registerRecognitionFirst(plugin);
    // Editor side.
    registerGlobalRemChangedListener(plugin, { superLight: true });
    registerSuperLightFocusCapture(plugin);
    registerGlobalOpenRemListener(plugin);
    if (FORK_FEATURES.pdfReader) registerHoveredReferenceTracking(plugin);
    return;
  }

  registerQueueExitListener(plugin, resetSessionItemCounter);
  registerQueueEnterListener(plugin, resetSessionItemCounter);
  registerURLChangeListener(plugin, resetSessionItemCounter); // FORK (2026-11-15): the reset on leaving a queue
  registerQueueCompleteCardListener(plugin);
  // FORK (282e8e4 sync, Deviation 13): Card Cluster ratings, read back for Flashcard History. From
  // upstream v1.0.256 it sights cards on every RevealAnswer; the owner has no Card Cluster, and
  // card features are off here (owner, 2026-12-07: "Else have card stuff disabled").
  if (FORK_FEATURES.cardSurface) registerClusterRatings(plugin);
  registerGlobalRemChangedListener(plugin);
  registerGlobalOpenRemListener(plugin);
  if (FORK_FEATURES.sessionAnalytics) registerQueueSessionTracking(plugin); // FORK (Deviation 13)
  registerDrillCardRatingListener(plugin);
  registerNativeDrillListeners(plugin);
  // FORK (Deviation 13): cooling in RemNote's own queues is part of the Priority Queue
  // engine (its Learn New path has no setting at all) — off with that subsystem.
  if (FORK_FEATURES.priorityReviewDocs) registerQueueCoolingListeners(plugin);
  // FORK (Deviation 13, 10297b3 sync): Recognition First holds back flashcards of new
  // bidirectional concepts — a flashcard-queue feature, off with the other queue extras.
  if (FORK_FEATURES.flashcardQueueExtras) registerRecognitionFirst(plugin);

  if (FORK_FEATURES.pdfReader) registerHoveredReferenceTracking(plugin); // FORK (Deviation 13): feeds only the source popups
  // FORK (2026-08-14, bug-hunt #50): this listener's whole job is to reopen the
  // `practiced_queues` sidebar, which the gates deny. Left unconditional it fired
  // on every Next/Dismiss/Reschedule for any KB that had `auto-focus-queue-dashboard`
  // stored as true — attempting a sidebar open that can never succeed. That
  // setting is also hidden from the popup, so it could not be turned off.
  if (FORK_FEATURES.practicedQueues) registerQueueDashboardRefocusListener(plugin);
  registerTagSubtreeCSSListeners(plugin);
}

/**
 * Restores the Practiced Queues dashboard after the user advances past an
 * IncRem. The IncRem "Next" paths (lib/incremental_rem) drop a short-lived flag
 * just before they advance the queue; we consume it here, in the plugin's
 * persistent context, once the next card has loaded — because the widget that
 * pressed Next has been torn down by then and its own window call would hang.
 * Gated by the "Auto focus Queue Dashboard" setting.
 *
 * Queue entry does NOT come through here: it has to open the sidebar from the
 * QueueEnter handler itself, since the first card loads before that handler
 * finishes and there is no later card load to hang the open off. See the note
 * in lib/queue_session.ts.
 *
 * The open itself, its retry and its wedge watchdog all live in
 * lib/queue_dashboard. Filter the console with [QDASH] to trace this.
 */
function registerQueueDashboardRefocusListener(plugin: ReactRNPlugin) {
  const STALE_MS = 5000;

  plugin.event.addListener(AppEvents.QueueLoadCard, undefined, async () => {
    const pending = await plugin.storage.getSession<{ at: number; source: string } | number>(
      pendingQueueDashboardRefocusKey
    );
    if (!pending) return;
    // Always clear, even if stale/disabled, so it can't fire on a later card.
    await plugin.storage.setSession(pendingQueueDashboardRefocusKey, undefined);

    const requestedAt = typeof pending === 'number' ? pending : pending.at;
    const source = typeof pending === 'number' ? 'unknown' : pending.source;
    if (!requestedAt || Date.now() - requestedAt > STALE_MS) return;

    const autoFocus = await getIESetting(plugin, autoFocusQueueDashboardId);
    if (!autoFocus) return;

    openQueueDashboard(plugin, source);
  });
}

/**
 * Tracks which reference is currently hovered in the editor/queue.
 *
 * `MouseOverLink` fires repeatedly while the cursor sits on a link, so we keep
 * this handler cheap: just record the target rem id + coords synchronously. The
 * expensive classification (is this a PDF/HTML source?) is deferred to whoever
 * consumes the hovered target via `getHoveredReference()`.
 */
let hoveredReference: { remId: RemId; clientX: number; clientY: number } | null = null;

export function getHoveredReference() {
  return hoveredReference;
}

function registerHoveredReferenceTracking(plugin: ReactRNPlugin) {
  plugin.event.addListener(AppEvents.MouseOverLink, undefined, (e: any) => {
    if (e?.remId) {
      hoveredReference = { remId: e.remId, clientX: e.clientX, clientY: e.clientY };
    }
  });
  plugin.event.addListener(AppEvents.MouseOutLink, undefined, (e: any) => {
    // Only clear if we're leaving the link we currently have stored, to avoid a
    // stale out-event wiping a fresher hover.
    if (!e?.remId || hoveredReference?.remId === e.remId) {
      hoveredReference = null;
    }
  });

  // Auto-close the floating Source window when the queue advances to a new card,
  // so a previous card's source never lingers (stale) over the new one.
  plugin.event.addListener(AppEvents.QueueLoadCard, undefined, async () => {
    const activeId = await plugin.storage.getSession<string>(sourceFloatingActiveIdKey);
    if (!activeId) return;
    await plugin.storage.setSession(sourceFloatingActiveIdKey, undefined);
    try {
      await plugin.window.closeFloatingWidget(activeId);
    } catch {
      /* already closed */
    }
  });
}
