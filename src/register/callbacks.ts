import {
  AppEvents,
  QueueItemType,
  ReactRNPlugin,
  SpecialPluginCallback,
} from '@remnote/plugin-sdk';
import {
  queueCounterId,
  queueLayoutFixId,
  queueHideElementsId,
  incrementalQueueActiveKey,
  currentIncrementalRemTypeKey,
  incremNotesSidebarRemIdKey,
  // FORK (Deviation 1): every plugin-scoped CSS selector builds from this prefix
  // match, and the queue item's pluginId falls back to the fork's own id.
  pluginIframeSelector,
  forkPluginId,
  queueHeldCandidateKey, // FORK (2026-10-11)
} from '../lib/consts';
import { consumePendingScrollRequest } from '../lib/remHelpers';
import { isNativeDrillQueue } from '../lib/mastery_drill_native';
import {
  PrefetchQueueInfo,
  VERBOSE_QUEUE_INJECTION,
  buildQueuePrefetch,
  confirmServed,
  isPrefetchReadyFor,
  readCardsPerRem,
  readDueCount,
  readUrgentDueCount, // FORK (Deviation 9)
  pendingWasDisplayed, // FORK (2026-10-10): displayed candidates are never rolled back
  readGates,
  resetQueuePrefetch,
  rollbackServed,
  scheduleQueuePrefetchRefill,
  refillNowIfDry, // FORK (2026-11-15, R-039)
  stillDueCountsHoldFor, // FORK (2026-11-15): the counter survives a rebuild for another mode
  takePrefetchedCandidate,
  waitForPrimedPrefetch, // FORK (2026-12-23, R-066)
} from '../lib/queue_prefetch';
import { GetNextCardProbe, rescueEmptyQueueStart, resetEmptyQueueRescue } from '../lib/queue_empty_start';
import { rearmEmptyQueueRescue } from '../lib/queue_empty_start'; // FORK (2026-11-15, R-039)
import { CARD_INFO_BAR_LIGHT_WIDGET } from '../lib/card_info_bar_dock';


// Registered once globally — safe because all selectors are highly specific to the
// incremental-everything plugin iframe and do not affect regular flashcard layout.
import { recordQueueEvent } from '../lib/queue_diagnostics'; // FORK (2026-11-14)
import { newSlotId } from '../lib/queue_swap'; // FORK (2026-12-23)

const QUEUE_LAYOUT_FIX_CSS = `
  .rn-queue:has(${pluginIframeSelector}[src*="widgetName=queue&"]) {
    height: 100% !important;
  }
  .rn-queue:has(${pluginIframeSelector}[src*="widgetName=queue&"]) .rn-queue__content,
  .rn-queue:has(${pluginIframeSelector}[src*="widgetName=queue&"]) .rn-queue__content .rn-flashcard,
  .rn-queue:has(${pluginIframeSelector}[src*="widgetName=queue&"]) .rn-queue__content .rn-flashcard__content,
  .rn-queue:has(${pluginIframeSelector}[src*="widgetName=queue&"]) .box-border:has(${pluginIframeSelector}[src*="widgetName=queue&"]),
  .rn-queue:has(${pluginIframeSelector}[src*="widgetName=queue&"]) div.fade-in-first-load:has(${pluginIframeSelector}[src*="widgetName=queue&"]),
  .rn-queue:has(${pluginIframeSelector}[src*="widgetName=queue&"]) div.fade-in-first-load:has(${pluginIframeSelector}[src*="widgetName=queue&"]) > div,
  .rn-queue:has(${pluginIframeSelector}[src*="widgetName=queue&"]) ${pluginIframeSelector}[src*="widgetName=queue&"] {
    flex-grow: 1 !important;
  }

  /* Beautiful variant: RemNote nests the card in a scroll layout whose stage and
     content wrappers size to their content, so the grow chain above stops there and
     the iframe falls back to its min-h-[500px]. The layout is already a min-h-full
     flex column (ending in the spacer that clears the overlaid answer buttons), so
     growing these two lets the card fill down to the buttons. */
  .queue-beautiful-box:has(${pluginIframeSelector}[src*="widgetName=queue&"]) .beautiful-queue-card-scroll-stage {
    display: flex !important;
    flex-direction: column;
    flex-grow: 1 !important;
    min-height: 0;
  }
  .queue-beautiful-box:has(${pluginIframeSelector}[src*="widgetName=queue&"]) .beautiful-queue-card-content {
    flex-grow: 1 !important;
    min-height: 0;
  }
  /* The layout's own filler (an empty "grow" div after the card, added by RemNote
     in Oct 2026) would take half of the free space beside the stage above,
     leaving a blank band between the reader and the answer buttons. */
  .queue-beautiful-box:has(${pluginIframeSelector}[src*="widgetName=queue&"]) .beautiful-queue-card-free-space {
    flex-grow: 0 !important;
  }
  /* RemNote sizes both the trailing spacer and the bottom fade mask as
     gradient (56px) + controls height + solid padding (24px), so scrolling text
     fades out behind the answer buttons. Our card fills the box and never scrolls
     under them, so those extra 80px were only a blank band above the buttons.
     Zeroing both vars shrinks the spacer and the mask together, keeping the
     gradient off the bottom of the reader. */
  .queue-beautiful-box:has(${pluginIframeSelector}[src*="widgetName=queue&"]) {
    --beautiful-queue-bottom-fade-gradient-height: 0px;
    --beautiful-queue-bottom-fade-solid-padding: 0px;
  }

  /* Ensure card_info_bar (our widget) renders above flashcard-repetition-history.
     The parent flashcard container is already "flex flex-col", so flex order is sufficient.
     Scoped to only activate when our card_info_bar iframe is present, so regular
     flashcards without the plugin widget are not affected. */
  .box-border.flex.flex-col:has(${pluginIframeSelector}[src*="widgetName=card_info_bar&"])
    .fade-in-first-load:has(iframe[data-plugin-id="flashcard-repetition-history"]) {
    order: 1;
  }

  /* Remove the default pt-6 top padding from the bottom action bar when our
     answer_buttons widget is present — the widget provides its own internal spacing. */
  .spaced-repetition__bottom:has(${pluginIframeSelector}[src*="widgetName=answer_buttons&"]) {
    padding-top: 0 !important;
  }
  /* Same for the bottom: the bar's sm:pb-8 (32px) sat on top of the widget's own
     12px bottom padding, a blank band under the info bar. Desktop widths only — on
     phones the default pb-6 also clears the home indicator. */
  @media (min-width: 640px) {
    .spaced-repetition__bottom:has(${pluginIframeSelector}[src*="widgetName=answer_buttons&"]) {
      padding-bottom: 4px !important;
    }
  }
`;

// Registered once globally — safe because the :has(iframe[...widgetName=queue...]) gate
// activates ONLY while the Plugin-type queue iframe is in the DOM:
//   • Race condition: if GetNextCard pre-fetches and returns null, the iframe is already
//     gone and the :has() selector stops matching automatically.
//   • Dual-type rems on flashcard turns: the queue widget uses
//     queueItemTypeFilter: QueueItemType.Plugin, so the iframe is never mounted on
//     plain flashcard turns — the selector never fires.
const QUEUE_HIDE_ELEMENTS_CSS = `
  /* Hide unwanted UI elements during incremental rem review.
     Gated on the Plugin queue iframe presence — self-deactivates the instant
     the iframe leaves the DOM, making timing-based race conditions impossible. */
  .rn-queue:has(${pluginIframeSelector}[src*="widgetName=queue&"]) .rn-flashcard-insights,
  .rn-queue:has(${pluginIframeSelector}[src*="widgetName=queue&"]) [data-cy="bottom-of-card-ai-suggestions"],
  .rn-queue:has(${pluginIframeSelector}[src*="widgetName=queue&"]) div.fade-in-first-load:has(div[data-cy="bottom-of-card-suggestions"]),
  .rn-queue:has(${pluginIframeSelector}[src*="widgetName=queue&"]) div.fade-in-first-load:has(iframe[data-plugin-id="flashcard-repetition-history"]) {
    display: none !important;
  }
`;


let sessionItemCounter = 0;

export const resetSessionItemCounter = () => {
  sessionItemCounter = 0;
  lastDecision = null;
  // The prefetch buffer, its seen set and its scope are all per-session. This
  // runs on both queue enter and queue exit, so nothing from a finished session
  // can leak into the next one.
  resetQueuePrefetch();
  resetEmptyQueueRescue();
};

/**
 * Rewinds the interval counter after a dropped injection.
 *
 * The counter exists only to space IncRems among flashcards. When RemNote drops
 * our item it shows a flashcard in its place, so the spacing is already
 * satisfied — rewinding makes the very next call an injection turn again
 * instead of waiting out another full interval. Without this, a single drop cost
 * the user `cardsPerRem + 1` more items before the next attempt.
 */
const rewindSessionItemCounter = () => {
  if (sessionItemCounter > 0) sessionItemCounter--;
};

// ---------------------------------------------------------------------------
// GetNextCard instrumentation
// ---------------------------------------------------------------------------
// RemNote awaits this callback with an internal deadline of about one second
// (measured: 993ms landed, 1088ms was dropped). Past it, RemNote stops waiting
// and loads a flashcard of its own; whatever we return afterwards is discarded
// with no error and no event.
//
// The callback now answers entirely from module state (see lib/queue_prefetch),
// so totalMs should read ~0–1ms. The instrumentation stays because it is what
// proves that, and because it is the only way a future regression that puts an
// await back on this path would ever be noticed.
//
// Two things are tracked:
//   1. Wall time of the call. Only ever PRINTED when it crosses
//      SLOW_CALL_WARN_MS, because at that point an `await` has crept back onto
//      a path that is supposed to be synchronous — the exact regression that
//      would resurrect the dropped-injection bug, and one that reports no
//      symptom of its own.
//   2. Whether the PREVIOUS decision actually reached the screen — read off the
//      `queueInfo` counters RemNote hands us, which is exact and costs nothing.
//      This is NOT diagnostics: it drives confirm-then-burn (see
//      verifyPreviousDecision). Its logging is separable; its logic is not.
//
// On (2): the first version compared our returned remId against
// `currentIncRemKey`, which the queue widget writes when it mounts. That
// produced FALSE DROP reports — under bridge congestion the widget can take
// longer to mount and write that key than RemNote takes to ask for the next
// item, so a perfectly good injection looked unconfirmed. The counters settle it
// without ambiguity:
//
//   cardsPracticed +1 and numCardsRemaining UNCHANGED  → a non-flashcard was
//     consumed, i.e. our Plugin item was shown.
//   cardsPracticed +1 and numCardsRemaining DECREASED  → a flashcard was
//     consumed instead — our item was dropped.
//   cardsPracticed UNCHANGED                           → same slot asked twice.
//
// A card rated AGAIN also leaves numCardsRemaining flat, so the SHOWN verdict is
// the softer of the two.
//
// DROPPED needs more than the counters, though. numCardsRemaining is RemNote's
// live queue size, and RemNote changes it on its own between two calls:
// refreshItems() runs after every sync, reloading due cards and removing ones
// that are no longer due (removeDoneCards), and a card rated AGAIN goes back in.
// A count that moved for those reasons read as a drop, rolled an IncRem back
// onto the buffer that the user was already reading, and served it again right
// after they pressed Next (Sep 2026).
//
// A drop is only physically possible for a late answer. RemNote calls us from
// its plugin card provider's preload, stores what we return as its
// pendingPluginCard, and hands that out on the very next pop — nothing in
// between discards it. Past the ~1s deadline it stops waiting instead. So the
// counters are trusted to mean "dropped" only when the answer was slow, and only
// when the count went DOWN.
const SLOW_CALL_WARN_MS = 800;
const DROP_POSSIBLE_MS = SLOW_CALL_WARN_MS;

type QueueInfo = {
  mode: 'practice-all' | 'in-order' | 'normal';
  cardsPracticed: number;
  subQueueId: string | undefined;
  numCardsRemaining: number;
};

type Decision = {
  seq: number;
  remId: string | null; // null = we deliberately yielded a flashcard turn
  reason: string;
  totalMs: number;
  cardsPracticed: number;
  numCardsRemaining: number;
};

let callSeq = 0;
let lastDecision: Decision | null = null;

const emptyQueueProbe: GetNextCardProbe = {
  seq: () => callSeq,
  answeredWithIncRem: () => !!lastDecision?.remId,
};

/**
 * FORK (2026-12-23, R-066, reproduced live): starts the empty-queue rescue for a queue RemNote has
 * stopped asking about. GetNextCard, which starts it otherwise, is called when a card is popped. A
 * queue without flashcards that was opened before the plugin was listening, or before the
 * Incremental Rems were loaded, has had its last pop, and it stayed on the finished screen with
 * Incremental Rems due until it was left and opened again. Called by the activation bootstrap
 * (register/events.ts) after it has entered the open queue; for the 'normal' mode only, the one
 * queue entry builds the candidates for.
 */
export async function rescueOpenQueue(plugin: ReactRNPlugin, subQueueId: string | undefined) {
  const info: PrefetchQueueInfo = { mode: 'normal', subQueueId };
  if (!(await waitForPrimedPrefetch(plugin, info, 20_000)) || readGates().blocked) return;
  // No screen type is the finished screen — or a queue RemNote is still loading. Asked twice.
  if ((await plugin.queue.getCurrentQueueScreenType()) !== undefined) return;
  await new Promise((r) => setTimeout(r, 1000));
  if ((await plugin.queue.getCurrentQueueScreenType()) !== undefined) return;
  rescueEmptyQueueStart(plugin, info, emptyQueueProbe);
}

/**
 * Confirms (or refutes) that the item returned by the PREVIOUS GetNextCard call
 * was actually displayed, using only the counters RemNote passes in. Purely
 * synchronous and free — no bridge traffic on the path whose latency is the
 * whole problem. See the block comment above for the decision table.
 *
 * This is not merely a log: it is the commit point for the confirm-then-burn
 * rule. A candidate is only written into the session's seen list once it is
 * known to have been displayed, and is otherwise returned to the buffer.
 */
function verifyPreviousDecision(plugin: ReactRNPlugin, queueInfo: QueueInfo) {
  const prev = lastDecision;
  if (!prev) return;

  const practicedDelta = queueInfo.cardsPracticed - prev.cardsPracticed;
  const remainingDelta = prev.numCardsRemaining - queueInfo.numCardsRemaining;
  const ctx = {
    practicedDelta,
    remainingDelta,
    tookMs: prev.totalMs,
    reason: prev.reason,
  };

  // FORK (2026-10-10): the queue widget's own report outranks the counters. If it
  // has mounted for the candidate we returned, that candidate WAS shown, whatever
  // cardsPracticed / numCardsRemaining did meanwhile (a sync refresh moves the
  // count on its own, and RemNote can re-run its preload for a slot it already
  // filled). Rolling a displayed rem back would serve it a second time, straight
  // after the user finished it — "✓ Already reviewed" where the next item should
  // be. Confirm it and let this call decide the next slot normally (no rewind).
  if (prev.remId !== null && pendingWasDisplayed()) {
    recordQueueEvent('verdict:on-screen', prev.remId, ctx); // FORK (2026-11-14)
    confirmServed(plugin);
    if (VERBOSE_QUEUE_INJECTION) {
      console.log(
        `👁 GetNextCard #${prev.seq}: IncRem ${prev.remId} was reported on screen by the queue ` +
          `widget — confirmed regardless of the counters.`,
        ctx
      );
    }
    return;
  }

  if (practicedDelta === 0) {
    // Observed so far ONLY as call #1→#2 at queue open, with the IncRem cache
    // still cold — including on calls well under the deadline, while genuinely
    // slower calls mid-session were never re-asked. So this reads as a
    // queue-entry artifact rather than a timeout retry. Logged, not accused.
    //
    // Either way, RemNote asking again for the same slot means our previous
    // answer did not stick. If that answer was an IncRem it must go back on the
    // buffer — leaving it pending would let the next serve overwrite it, losing
    // the candidate without ever marking it seen or showing it.
    recordQueueEvent('verdict:same-slot', prev.remId, ctx); // FORK (2026-11-14)
    if (prev.remId !== null) {
      rollbackServed();
      rewindSessionItemCounter();
    }
    if (VERBOSE_QUEUE_INJECTION) {
      console.log(
        `🔁 GetNextCard #${prev.seq}: same slot asked again ` +
          `(cardsPracticed still ${queueInfo.cardsPracticed}) after our ${prev.totalMs}ms response.` +
          (prev.remId !== null ? ` Candidate ${prev.remId} set aside for a few seconds (held), then back on the buffer.` : ''),
        ctx
      );
    }
    return;
  }

  if (prev.remId === null) return; // we yielded a flashcard on purpose; nothing to verify

  if (remainingDelta !== 0 && (remainingDelta < 0 || prev.totalMs < DROP_POSSIBLE_MS)) {
    // The queue changed size under us (sync refresh, AGAIN re-insert), but an
    // answer this fast cannot have been dropped — see the block comment above.
    recordQueueEvent('verdict:shown-size-moved', prev.remId, ctx); // FORK (2026-11-14)
    confirmServed(plugin);
    console.log(
      `ℹ️ GetNextCard #${prev.seq}: queue size moved by ${-remainingDelta} while IncRem ` +
        `${prev.remId} was served in ${prev.totalMs}ms — RemNote's own queue refresh, not a drop.`,
      ctx
    );
  } else if (remainingDelta === 0) {
    recordQueueEvent('verdict:shown', prev.remId, ctx); // FORK (2026-11-14)
    confirmServed(plugin);
    if (VERBOSE_QUEUE_INJECTION) {
      console.log(
        `✅ GetNextCard #${prev.seq}: IncRem ${prev.remId} WAS SHOWN — flashcard count held at ` +
          `${queueInfo.numCardsRemaining} while cardsPracticed advanced (${prev.totalMs}ms).`,
        ctx
      );
    }
  } else {
    recordQueueEvent('verdict:dropped', prev.remId, ctx); // FORK (2026-11-14)
    const recovered = rollbackServed();
    rewindSessionItemCounter();
    // Unconditional: a dropped injection is the failure this whole subsystem
    // exists to prevent. If it starts happening again, it must be visible
    // without anyone having to switch logging on first.
    console.warn(
      `⛔ GetNextCard #${prev.seq}: DROPPED INJECTION — we returned IncRem ${prev.remId} after ` +
        `${prev.totalMs}ms, but RemNote consumed ${remainingDelta} flashcard(s) instead. ` +
        (recovered
          ? `Candidate set aside for a few seconds (held), then back on the buffer; the interval counter is rewound.`
          : `Nothing pending to recover.`),
      ctx
    );
  }
}

export function registerCallbacks(plugin: ReactRNPlugin, opts?: { superLight?: boolean }) {
  registerPendingScrollListener(plugin);
  // Super Light Mode (lib/super_light.ts): no GetNextCard callback and no queue
  // widget are registered, so RemNote never asks this plugin for a card and the
  // phone queue holds flashcards only.
  if (opts?.superLight) {
    // The one rule of the layout stylesheet that concerns flashcards: our bar above
    // the Flashcard Repetition History plugin's, as outside the mode.
    plugin.app.registerCSS(
      queueLayoutFixId,
      `.box-border.flex.flex-col:has(${pluginIframeSelector}[src*="widgetName=${CARD_INFO_BAR_LIGHT_WIDGET}&"])
    .fade-in-first-load:has(iframe[data-plugin-id="flashcard-repetition-history"]) {
    order: 1;
  }`
    );
    return;
  }

  plugin.app.registerCSS(queueLayoutFixId, QUEUE_LAYOUT_FIX_CSS);
  plugin.app.registerCSS(queueHideElementsId, QUEUE_HIDE_ELEMENTS_CSS);

  plugin.app.registerCallback<SpecialPluginCallback.GetNextCard>(
    SpecialPluginCallback.GetNextCard,
    async (queueInfo) => {
      const startedAt = Date.now();
      const seq = ++callSeq;

      // Did the item we returned LAST time actually make it onto the screen?
      // Answered from `queueInfo` alone, so it costs nothing — and it is what
      // commits the previous candidate to the seen list or rolls it back.
      verifyPreviousDecision(plugin, queueInfo);

      const prefetchInfo: PrefetchQueueInfo = {
        mode: queueInfo.mode,
        subQueueId: queueInfo.subQueueId,
      };

      /**
       * Single exit point. Records the decision so the NEXT call can verify it —
       * that part is load-bearing and runs regardless of logging.
       */
      const finish = <T extends { remId: string } | null>(result: T, reason: string): T => {
        const totalMs = Date.now() - startedAt;
        lastDecision = {
          seq,
          remId: result?.remId ?? null,
          reason,
          totalMs,
          cardsPracticed: queueInfo.cardsPracticed,
          numCardsRemaining: queueInfo.numCardsRemaining,
        };
        // FORK (2026-11-14): every answer goes into the queue's event record.
        recordQueueEvent('answer', result?.remId ?? null, {
          seq,
          reason,
          ms: totalMs,
          practiced: queueInfo.cardsPracticed,
          remaining: queueInfo.numCardsRemaining,
        });
        // FORK (2026-10-11, reproduced live): remember the item RemNote now holds for its next slot. A plugin restart forgets
        // it, and the restarted plugin served it once more for the slot after it — the same item twice in a row (the
        // activation bootstrap in events.ts marks it seen). (2026-12-30) At every answer, "nothing" too: written for an item
        // alone, the key went on naming the last one long after that was on the screen, and once Another had been through all
        // of them a restart took it for shown. Fire-and-forget, like everything on this path.
        void plugin.storage.setSession(queueHeldCandidateKey, result?.remId ?? null).catch(() => undefined);
        const label = result ? `IncRem ${result.remId}` : 'flashcard (null)';
        if (totalMs >= SLOW_CALL_WARN_MS) {
          // Unconditional. This path is synchronous by construction, so it can
          // only take this long if someone has put an `await` back in front of a
          // return — which silently reintroduces dropped injections in large KBs.
          console.warn(
            `🐢 GetNextCard #${seq} → ${label} [${reason}] took ${totalMs}ms — ` +
              `slow enough that RemNote may have stopped waiting. An await has ` +
              `crept back onto this path; it is supposed to be synchronous.`
          );
        } else if (VERBOSE_QUEUE_INJECTION) {
          console.log(`⏱️ GetNextCard #${seq} → ${label} [${reason}] in ${totalMs}ms`);
        }
        return result;
      };

      // Helper: clear stale sidebar signals when returning null (flashcard turn).
      // The QueueComponent's useEffect cleanup is unreliable — RemNote can
      // destroy its iframe before React cleanup fires. This main-process
      // helper guarantees the signals are cleared.
      const clearStaleIncRemSignals = () => {
        plugin.storage.setSession(incrementalQueueActiveKey, false);
        plugin.storage.setSession(currentIncrementalRemTypeKey, undefined);
        // Also clear the rem-extract id the notes sidebar keys off. ExtractViewer's
        // unmount cleanup that clears this is unreliable during sandbox teardown,
        // and its sidebar guard (remExtractId === currentIncRemId) can't catch a
        // stale value here because currentIncRemKey is also stale on a flashcard
        // turn — both end up equal to the previous rem, so the sidebar would keep
        // showing it. Clearing here (main process) guarantees the empty state.
        plugin.storage.setSession(incremNotesSidebarRemIdKey, undefined);
      };

      // ---------------------------------------------------------------------
      // Everything from here to the return is synchronous by design.
      //
      // No `await`. Not for storage, not for settings, not for rem lookups. The
      // decision is read out of module state that lib/queue_prefetch keeps warm
      // in the background, so this callback cannot be pushed past RemNote's
      // ~1s deadline by bridge congestion no matter how busy the plugin is.
      //
      // Side effects (counter CSS, review timestamp, sidebar signal clearing,
      // buffer rebuild) are all fired WITHOUT await. Putting an `await` back in
      // front of any return below is exactly what caused injections to be
      // silently dropped in large KBs.
      // ---------------------------------------------------------------------

      // The regular-queue Mastery Drill serves drill cards only (lib/mastery_drill_native).
      if (isNativeDrillQueue(queueInfo.subQueueId)) {
        clearStaleIncRemSignals();
        return finish(null, 'mastery-drill');
      }

      const gates = readGates();
      if (gates.blocked) {
        // A No-IncRem timer is running, or IncRems are disabled on this device.
        plugin.app.registerCSS(queueCounterId, '');
        clearStaleIncRemSignals();
        scheduleQueuePrefetchRefill(plugin, prefetchInfo);
        return finish(null, gates.reason ?? 'blocked');
      }

      // No flashcards left: RemNote may be showing its end screen with our answer
      // parked for a pop that never comes — always so when a queue opens with
      // only IncRems due. See lib/queue_empty_start. Never awaited.
      if (queueInfo.numCardsRemaining === 0) {
        rescueEmptyQueueStart(plugin, prefetchInfo, emptyQueueProbe);
      }

      const cardsPerRem = readCardsPerRem();
      const intervalBetweenIncRem =
        typeof cardsPerRem === 'number' ? cardsPerRem + 1 : cardsPerRem;
      const dueCount = readDueCount();
      const urgentDueCount = readUrgentDueCount(); // FORK (Deviation 9): the parenthesised figure

      // Queue counter suffix (" + N" due IncRems). Never awaited, as before.
      //
      // FORK (2026-08-15, caught by in-app testing after the 9d2ea3a merge): only
      // write this once the prefetch has a REAL number.
      //
      // `state.dueCount` initialises to 0 and is only assigned during the prefetch
      // build, but this runs on every call — so the first calls at queue open
      // stamped " + 0" over the correct total QueueEnter had just written via
      // registerQueueCounter (Deviation 9). Observed: the console reported 2002 due
      // IncRems while the counter on screen read "45 + 0".
      //
      // `isPrefetchReadyFor` is the right discriminator, not `dueCount > 0`: it
      // distinguishes "not built yet" from "built, and the answer really is 0", so a
      // genuinely empty queue still shows " + 0".
      if (isPrefetchReadyFor(prefetchInfo)) {
        plugin.app.registerCSS(
          queueCounterId,
          `
        .rn-queue__card-counter {
          /*visibility: hidden;*/
        }

        .light .rn-queue__card-counter:after {
          content: ' + ${dueCount} (${urgentDueCount})';
        }

        .dark .rn-queue__card-counter:after {
          content: ' + ${dueCount} (${urgentDueCount})';
        }

        /* FORK (2026-10-10): RemNote's Beautiful queue variant draws its counter as
           "N Left" in a different element (.queue__count, inside the chrome bar), so
           the suffix above never applied there. Scoped to the Beautiful chrome so it
           can never double up in Compact. */
        .queue-beautiful-chrome .queue__count:after {
          content: '+ ${dueCount} (${urgentDueCount})';
          margin-left: 0.3em; /* .queue__count is a flex row, which trims a leading space */
        }`.trim()
        );
      }

      const shouldShowIncRem =
        (typeof intervalBetweenIncRem === 'number' &&
          (sessionItemCounter + 1) % intervalBetweenIncRem === 0) ||
        queueInfo.numCardsRemaining === 0 ||
        intervalBetweenIncRem === 'no-cards';

      if (VERBOSE_QUEUE_INJECTION) {
        console.log('🎯 GetNextCard → deciding NEXT item:', {
          willShowIncRem: shouldShowIncRem,
          sessionItemCounter,
          counterCheck:
            typeof intervalBetweenIncRem === 'number'
              ? `(${sessionItemCounter}+1) % ${intervalBetweenIncRem} = ${
                  (sessionItemCounter + 1) % intervalBetweenIncRem
                }`
              : intervalBetweenIncRem,
          numCardsRemaining: queueInfo.numCardsRemaining,
          dueIncRems: dueCount,
          prefetchReady: isPrefetchReadyFor(prefetchInfo),
        });
      }

      if (!shouldShowIncRem) {
        sessionItemCounter++;
        // Flashcard turn — the hide CSS is globally registered and self-deactivates
        // via :has() when the Plugin iframe is absent; no manual clearing needed.
        clearStaleIncRemSignals();
        scheduleQueuePrefetchRefill(plugin, prefetchInfo);
        return finish(null, 'interval-not-reached');
      }

      if (!isPrefetchReadyFor(prefetchInfo)) {
        // The buffer was built for a different queue (the mode or sub-queue
        // changed), or the plugin activated mid-session and has never built one.
        // Rebuild for the real parameters immediately — this turn yields a
        // flashcard rather than blocking on it.
        //
        // FORK (2026-11-15, review): upstream clears the counter here, its number being
        // "not yet served" for the buffer it no longer has. The fork's number is "still due
        // in this queue's scope" (Deviation 9), which a change of MODE does not touch — and
        // QueueEnter primes for 'normal', so a document's Practice All / Practice in Order
        // always pass through here once: the counter was blank for the whole first item.
        // It is cleared only when no numbers exist for this scope.
        if (!stillDueCountsHoldFor(prefetchInfo)) plugin.app.registerCSS(queueCounterId, '');
        sessionItemCounter++;
        clearStaleIncRemSignals();
        void buildQueuePrefetch(plugin, prefetchInfo);
        return finish(null, 'prefetch-not-ready');
      }

      // `allowDeferred` when no flashcards remain: with nothing left for the
      // IncRem to spoil this session, holding it back would only cost the user
      // the review. See spoiler protection in lib/queue_prefetch.
      const candidate = takePrefetchedCandidate(prefetchInfo, {
        allowDeferred: queueInfo.numCardsRemaining === 0,
      });
      if (!candidate) {
        // Nothing left to SERVE: nothing due and in scope, every candidate already shown
        // this session, or every candidate failed verification.
        //
        // FORK (2026-11-15, review): upstream clears the counter here — its number was "not
        // yet served", so nothing to serve meant 0. The fork's number is "still due"
        // (Deviation 9): after a few Skips or 🔄 in a small queue nothing is left to serve
        // while several are still due, and the clear made the suffix vanish on every such
        // turn and come back on the next flashcard turn. The write above already shows the
        // right number — also when it is 0.
        sessionItemCounter++;
        clearStaleIncRemSignals();
        // FORK (2026-11-15, R-039, reproduced live): the buffer ran dry while more are due — a
        // fast run of Skips or 🔄. Refill now, not after the next pause; and with no flashcards
        // left let the empty-queue rescue run again: RemNote shows its finished screen next and
        // the item it parks for that screen is shown only by the rescue's pop.
        // (2026-12-30, reproduced live) At every "nothing", also when nothing more is due by now: RemNote asks while the
        // last item is still up, and what becomes due until that is done with was counted and never shown.
        if (queueInfo.numCardsRemaining === 0) rearmEmptyQueueRescue(prefetchInfo);
        if (!refillNowIfDry(plugin, prefetchInfo)) scheduleQueuePrefetchRefill(plugin, prefetchInfo);
        return finish(null, 'no-due-increms');
      }

      // FORK (2026-10-11, review, reproduced live): the review clock is no longer started
      // here. RemNote asks for this slot while the previous card is still on screen
      // (Deviation 15), so the time spent on that card was counted as this item's review —
      // and a re-ask of the slot after this item while it is on screen restarted its clock.
      // The queue widget starts it when the item appears (widgets/queue.tsx).

      // Refill in the background while the user reads this item. The candidate
      // is NOT written to the seen list here — see confirm-then-burn in
      // verifyPreviousDecision.
      // FORK (2026-11-15, R-039): at once when this take emptied the buffer while more are due.
      if (!refillNowIfDry(plugin, prefetchInfo)) scheduleQueuePrefetchRefill(plugin, prefetchInfo);

      sessionItemCounter++;
      return finish(
        {
          type: QueueItemType.Plugin,
          remId: candidate.remId,
          // FORK: RemNote routes the returned item by this id. Upstream hardcodes
          // its own, which is guaranteed wrong here (Deviation 1) and makes the item
          // be dropped. Never accept upstream's literal back.
          pluginId: plugin.manifest?.id || plugin.id || forkPluginId,
          ieSlot: newSlotId(), // FORK (2026-12-23, Deviation 16): see lib/queue_swap.ts
        },
        'inject'
      );
    }
  );
}

function registerPendingScrollListener(plugin: ReactRNPlugin) {
  // Pending-scroll listener. Runs in the main-process context, so the
  // polling and setTimeouts inside `consumePendingScrollRequest` survive
  // the widget iframe death caused by `setRemWindowTree` reorganizing the
  // panes. Triggered widgets stash their request in session storage and
  // call openRemInNewPane; this listener picks it up after the layout
  // settles.
  let scrollInflight = false;
  plugin.event.addListener(AppEvents.CurrentWindowTreeChange, undefined, async () => {
    if (scrollInflight) return;
    scrollInflight = true;
    try {
      await consumePendingScrollRequest(plugin);
    } catch (e) {
      console.error('[pending-scroll listener] consume threw:', e);
    } finally {
      scrollInflight = false;
    }
  });
}
