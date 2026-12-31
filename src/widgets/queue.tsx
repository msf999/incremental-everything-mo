import {
  renderWidget,
  usePlugin,
  useRunAsync,
  useTrackerPlugin,
  WidgetLocation,
} from '@remnote/plugin-sdk';
import { withHoverTips } from '../components/HoverTipLayer';
import React, { useEffect, useRef, useState } from 'react';
import { Reader } from '../components/Reader';
import { VideoViewer } from '../components/Video';
import { VideoExtractViewer } from '../components/VideoExtractViewer';
import { LocalVideoViewer } from '../components/LocalVideoViewer';
import { NativeVideoViewer } from '../components/NativeVideoViewer';
import { ExtractViewer } from '../components/ExtractViewer';
import { IsolatedCardViewer } from '../components/IsolatedCardViewer';
import { DismissedNotice } from '../components/DismissedItem'; // FORK (2026-12-31)
import { remToActionItemType } from '../lib/incremental_rem';
import {
  incrementalQueueActiveKey,
  queueIncRemShownKey,
  currentIncrementalRemTypeKey,
  forkPluginId,
  activeHighlightIdKey,
  isolatedQueueModeId,
  IsolatedQueueMode,
  defaultVideoPlayerId,
  DefaultVideoPlayer,
  powerupCode,
  dismissedPowerupCode, // FORK (2026-12-31)
  currentHostDocumentIdKey,
  queueSlotSwapKey, // FORK (Deviation 16)
  QueueSlotSwap,
  queueSlotOnScreenKey, // FORK (2026-12-23)
  queueShownDocumentKey, // FORK (2026-12-26)
  incremReviewStartTimeKey, // FORK (2026-10-11)
  queueLeftAfterReviewKey, // FORK (2026-11-14)
  QueueLeftAfterReview,
  queueRepeatSkippedKey,
  queueReviewedInSessionKey, // FORK (2026-12-07)
  queueStaleSkippedKey,
  queueWidgetInstanceKey, // FORK (2026-12-23)
} from '../lib/consts';
import dayjs from 'dayjs'; // FORK (2026-12-07)
import { recordQueueWidgetEvent } from '../lib/queue_diagnostics'; // FORK (2026-11-14)
import { setCurrentIncrementalRem, getIncrementalRemFromRem } from '../lib/incremental_rem';
import { safeRemTextToString } from '../lib/pdfUtils';
import { startIncRemEngagement, endIncRemEngagement } from '../lib/queue_session';
import { FORK_FEATURES } from '../lib/fork_gates';
import { useIESettingOptional } from '../lib/settings';
import { untilAnswered } from '../lib/track'; // FORK (2026-12-28)
import { MOBILE_QUEUE_PADDING, mobileExperiment } from '../lib/mobile_experiments'; // MOBILE-EXPERIMENT
import { keepFocusWithRemNote } from '../lib/keep_focus_with_remnote'; // FORK (2026-10-11)
import { remInSlot, slotOf } from '../lib/queue_swap'; // FORK (2026-12-23)
// FORK (2026-11-14): fallback values for RemNote's --rn-clr-* variables, which never reach a
// plugin frame on iOS (as in queue_info_bar and answer_buttons) — the queue body's text
// would be black in dark mode. Zero specificity, so desktop is unchanged — but for the one
// variable RemNote does not define, which the call below takes care of (lib/phone.ts).
import '../rn_theme_vars.css';
import { keepBorderVariableUndefinedOffPhone, keepPageSeeThroughOnPhone } from '../lib/phone'; // FORK (2026-11-15, review)

keepBorderVariableUndefinedOffPhone();
keepPageSeeThroughOnPhone(); // FORK (2026-12-23)

type ViewMode = 'isolated' | 'context';

// MOBILE-EXPERIMENT M1 (lib/mobile_experiments.ts): the container's `box-border p-2` as
// inline style, for the phone app's frame that RemNote's stylesheet never reaches.
const M1_CONTAINER_STYLE = mobileExperiment('inlineLayout')
  ? { boxSizing: 'border-box' as const, padding: MOBILE_QUEUE_PADDING }
  : {};

export function QueueComponent() {
  const plugin = usePlugin();
  // FORK (2026-12-25): the view picked with the card's own buttons, and for which Rem (`viewMode`, below).
  const [pickedView, setPickedView] = useState<{ remId: string; mode: ViewMode } | undefined>(undefined);
  const [sourceDocName, setSourceDocName] = useState<string | undefined>();
  const [showSpark, setShowSpark] = useState(false);

  // FORK (2026-12-28, lib/track.ts): what this widget cannot do without is asked again when RemNote refuses it. A hook
  // that has thrown never runs again: the item's place stayed empty, also for what Another put there, and the
  // queue's keys acted on nothing.
  const ctx = useRunAsync(
    () => untilAnswered('the queue slot', () => plugin.widget.getWidgetContext<WidgetLocation.Flashcard>()),
    []
  );

  // FORK (Deviation 16, 2026-10-10): Another (lib/queue_swap.ts). RemNote keeps its own
  // rem for this slot (ctx.remId); when Another has put a different one there, the widget
  // shows that instead, and everything below keys on `remId` — the rem on screen.
  // `remId` stays undefined until the swap key has loaded (null = no swap), so a
  // swapped slot revisited with Previous never flashes the set-aside rem first.
  const slotSwap = useTrackerPlugin(
    (rp) => untilAnswered('the swap', async () => (await rp.storage.getSession<QueueSlotSwap | null>(queueSlotSwapKey)) ?? null),
    []
  );
  const remId = ctx && slotSwap !== undefined ? remInSlot(ctx, slotSwap) : undefined;
  const slot = ctx && slotOf(ctx); // FORK (2026-12-23)

  // FORK (2026-08-14, bug-hunt #18): guards the auto-advance effects below so at
  // most one of them can remove a card. Reset per item, since a fresh queue item
  // may legitimately need its own advance.
  const autoAdvancedRef = useRef(false);
  useEffect(() => {
    autoAdvancedRef.current = false;
  }, [remId]);

  // FORK (2026-11-14, owner report, reproduced live): the item just reviewed with Next showed
  // up again at once, as "Already reviewed". RemNote can hold an item the plugin handed it
  // twice (lib/queue_prefetch.ts, `held`, closes the way that happened); a returned item
  // cannot be taken back, so this is the net under it. When this widget mounts for the very
  // rem a review left a moment ago and RemNote is not walking back through its history
  // (Previous), it is a repeat nobody asked for: move on, once. Deviation 8's row stays for
  // what it is meant for — Previous, and an item another device reviewed.
  //
  // (2026-11-15, review.) The mark alone says "just reviewed": it is written only after a
  // successful save, and the QueueEnter listener clears it, so a new session can never meet
  // one. It used to be required as well that the rem was no longer due — which left out an
  // item that stays due after its review (Rotation 0): its repeat came back on the normal
  // row, where Next recorded a second review.
  useEffect(() => {
    if (!remId) return;
    let cancelled = false;
    (async () => {
      const left = await plugin.storage.getSession<QueueLeftAfterReview | null>(queueLeftAfterReviewKey);
      if (cancelled || !left || left.remId !== remId || Date.now() - left.at > 15000) return;
      const lookback = await plugin.queue.inLookbackMode();
      if (cancelled || lookback) return;
      if (autoAdvancedRef.current) return;
      autoAdvancedRef.current = true;
      // The record first: the advance tears this widget down, and nothing after it runs.
      await plugin.storage.setSession(queueLeftAfterReviewKey, null);
      await recordQueueWidgetEvent(plugin, 'repeat:skipped', remId, { msAfterReview: Date.now() - left.at });
      await plugin.storage.setSession(queueRepeatSkippedKey, { remId, at: Date.now() });
      // Look again before moving on: those were three round trips, and if the item changed
      // meanwhile (a press on Next, a 🔄) the advance would take the NEXT item away, unreviewed.
      if (cancelled) return;
      plugin.queue.removeCurrentCardFromQueue();
    })().catch((e) => console.error('[QueueComponent] repeat check failed', e));
    return () => {
      cancelled = true;
    };
  }, [remId, plugin]);

  // FORK (2026-12-07, owner request, reproduced live): an item reviewed elsewhere — on another
  // device, typically — before it came on screen here. The prefetch re-reads every candidate
  // before serving it and passes over one that is no longer due (lib/queue_prefetch.ts,
  // 'notDue'); this is the net for what that check cannot reach: the item RemNote already holds
  // for the next slot, or one checked before the other device's review had synced (right after
  // start-up). Shown in RemNote's normal course, it is skipped with a toast. After Previous
  // (lookback mode) it keeps Deviation 8's already-reviewed row, and an item reviewed in this
  // session is the repeat check's (above). Only a review recorded before it came on screen
  // counts, so a quick Next on the item itself is never taken for one.
  useEffect(() => {
    if (!remId) return;
    let cancelled = false;
    const shownAt = Date.now();
    (async () => {
      const rem = await plugin.rem.findOne(remId);
      if (cancelled || !rem) return;
      const fresh = await getIncrementalRemFromRem(plugin, rem);
      if (cancelled || !fresh || !(Date.now() < fresh.nextRepDate)) return;
      const lastAt = (fresh.history || []).reduce((latest, entry) => Math.max(latest, entry?.date ?? 0), 0);
      if (lastAt >= shownAt) return;
      const reviewedHere = (await plugin.storage.getSession<string[] | null>(queueReviewedInSessionKey)) ?? [];
      if (cancelled || reviewedHere.includes(remId)) return;
      const lookback = await plugin.queue.inLookbackMode();
      if (cancelled || lookback || autoAdvancedRef.current) return;
      autoAdvancedRef.current = true;
      const title = (await safeRemTextToString(plugin, rem.text)).trim() || 'This item';
      const shortTitle = title.length > 60 ? `${title.slice(0, 57)}…` : title;
      // The record and the note for the cache first: the advance tears this widget down.
      await recordQueueWidgetEvent(plugin, 'stale:skipped', remId, { nextRepDate: fresh.nextRepDate, lastAt });
      await plugin.storage.setSession(queueStaleSkippedKey, { remId, at: Date.now() });
      if (cancelled) return;
      await plugin.app.toast(
        `Skipped “${shortTitle}”: already reviewed — next ${dayjs(fresh.nextRepDate).format('ddd D MMM')}.`
      );
      // As in the repeat check: if the item changed meanwhile, the advance would take the NEXT one.
      if (cancelled) return;
      plugin.queue.removeCurrentCardFromQueue();
    })().catch((e) => console.error('[QueueComponent] already-reviewed check failed', e));
    return () => {
      cancelled = true;
    };
  }, [remId, plugin]);

  // All hooks must run before any early return — keep this block above the
  // `if (!remId) return null` guard further down.
  const remAndType = useTrackerPlugin(
    async (rp) => {
      if (!remId) return undefined;
      const rem = await untilAnswered('the item in the queue', () => rp.rem.findOne(remId)); // FORK (2026-12-28)
      if (!rem) {
        console.log('[QueueComponent] remAndType: rem not found for', remId);
        return null;
      }
      // FORK (2026-12-26): drawn as itself when RemNote refuses one of the questions about its type. The SDK
      // never runs a tracker again that has thrown: the item's place stayed empty, also after Another.
      const result = await remToActionItemType(rp, rem).catch((error) => {
        console.error('[QueueComponent] could not tell the type of this item; shown as a Rem', remId, error);
        return { rem, type: 'rem' as const };
      });
      console.log('[QueueComponent] remAndType resolved:', {
        slotRemId: ctx?.remId,
        shownRemId: remId,
        type: result?.type,
        remId: result?.rem?._id,
        hasExtract: !!(result as any)?.extract,
      });
      // FORK (2026-12-25): whose answer this is. After Another the old one stands until the new one is here.
      return result && { ...result, shownRemId: remId };
    },
    [remId]
  );

  // Optional form on purpose: the item is not drawn before the setting is known (`viewMode`,
  // below); the default, seen during the loading frame, could draw it in the wrong view.
  const isolatedMode = useIESettingOptional(isolatedQueueModeId);
  const isolatedDefaultForHighlight = isolatedMode === 'highlights' || isolatedMode === 'both';
  const isolatedDefaultForRem = isolatedMode === 'rems' || isolatedMode === 'both';

  // Hybrid IncRems (a full-document PDF/HTML reading source AND their own outline
  // content): offer a Reader ↔ Outline toggle when the IncRem also has a read
  // point set on one of its descendants. This lets the user flip to the outline
  // (with read-point emphasis + auto-scroll) without leaving the queue or
  // re-tagging. The `#extractviewer` tag remains the explicit way to default a
  // hybrid to the ExtractViewer instead.
  const incRemRem = useTrackerPlugin(
    async (rp) => (remId ? await rp.rem.findOne(remId) : null),
    [remId]
  );
  // FORK DEVIATION (outline-first queue): upstream offers this toggle only when a
  // read point has been set on a descendant, and defaults to the Reader — so an
  // IncRem with a PDF attached shows the PDF, not the Rem. We want the Rem itself
  // in the queue body for every reading-type item, so the toggle is offered for
  // all pdf/html cards and the outline is the default. The Reader is still one
  // click away via '📄 Read document'. Highlight types are excluded deliberately:
  // they are already handled by IsolatedCardViewer (which shows the highlight
  // text, not the document) and their '← Back to isolated view' button occupies
  // the same top-right slot as this toggle.
  const outlineCapableType = remAndType?.type === 'pdf' || remAndType?.type === 'html';
  // FORK (Deviation 13): with the PDF reader disabled there is nothing to toggle
  // to — the outline is the only body, so the 📄 button disappears entirely.
  const offerOutlineToggle = outlineCapableType && FORK_FEATURES.pdfReader;
  // true = Outline (ExtractViewer, our default), false = Reader. Reset on card change.
  const [outlineView, setOutlineView] = useState(true);
  useEffect(() => { setOutlineView(true); }, [remId]);

  // RemNote video Rems can play in the plugin's player or RemNote's: the
  // setting picks one per card, and the card's switch button overrides it.
  const defaultVideoPlayer = useIESettingOptional(defaultVideoPlayerId);
  const [videoPlayer, setVideoPlayer] = useState<DefaultVideoPlayer | null>(null);
  // FORK (Deviation 16): keyed on the rem SHOWN (a 🔄 swap changes it within one slot) — upstream: ctx?.remId.
  useEffect(() => { setVideoPlayer(null); }, [remId]);
  // Undefined while the setting loads: render nothing rather than the wrong player.
  const activeVideoPlayer = videoPlayer ?? defaultVideoPlayer;

  // This hook signals the component's state.
  useEffect(() => {
    plugin.storage.setSession(incrementalQueueActiveKey, true);
    return () => {
      plugin.storage.setSession(incrementalQueueActiveKey, false);
    };
  }, [plugin]);

  // FORK (2026-12-23): which widget on the page this is, so that a command can ask RemNote where the
  // queue's view lies (lib/queue_text_selection.ts, the cursor nobody put there).
  const instance = Number(ctx?.widgetInstanceId);
  useEffect(() => {
    if (Number.isFinite(instance)) void plugin.storage.setSession(queueWidgetInstanceKey, instance);
  }, [instance, plugin]);

  // FORK (2026-10-11, review, reproduced live): the review clock starts when the item
  // appears. GetNextCard started it when it served the item, but RemNote asks for the next
  // slot one item ahead (Deviation 15), so that was while the PREVIOUS card was still on
  // screen, and the time spent on it was counted as this item's review: a flashcard on screen
  // for about 28 s, then Next about 9 s into the Incremental Rem that followed, recorded 37 s.
  // Keyed on `remId`, so a 🔄 swap restarts it as well (Deviation 16).
  useEffect(() => {
    if (remId) void plugin.storage.setSession(incremReviewStartTimeKey, Date.now());
  }, [remId, plugin]);

  // Drive PracticedQueues IncRem count + time from explicit mount/unmount of
  // this widget rather than the QueueLoadCard heuristic. Mount = engagement
  // starts (count++ unless this is a queue→editor handoff). Unmount or remId
  // change = engagement ends (accumulated time is added to the session).
  useEffect(() => {
    if (!remId) return;
    // FORK (Deviation 13): engagement events only feed Practiced Queues /
    // dashboards; with session analytics off nothing drains the event queue,
    // so don't produce them.
    if (!FORK_FEATURES.sessionAnalytics) return;
    startIncRemEngagement(plugin, remId);
    return () => {
      endIncRemEngagement(plugin);
    };
  }, [remId, plugin]);

  // Says which Incremental Rem the queue has just put on screen, once per mount. Follow the
  // Queue in the Corpus Reader goes by it: QueueLoadCard names no Rem on an IncRem turn.
  // FORK (Deviation 16): `remId`, the rem on screen — a 🔄 swap shows another one than ctx.remId.
  // FORK (Deviation 13): only with the Corpus Reader, the one thing that reads it.
  useEffect(() => {
    if (!remId || !FORK_FEATURES.corpusTools) return;
    plugin.storage.setSession(queueIncRemShownKey, { remId, at: Date.now() });
  }, [remId, plugin]);

  // FORK (2026-12-23, Deviation 16): which slot this is, for Another. Ahead of the Rem's name in the
  // effect below, so that whoever sees the name finds the slot.
  useEffect(() => {
    if (slot && remId) void plugin.storage.setSession(queueSlotOnScreenKey, { slot, remId });
  }, [slot, remId, plugin]);

  // FORK (2026-12-26): and whose page is drawn for it: an item with one ordinary source is shown as that source.
  const drawnRemId = remAndType?.shownRemId === remId && remAndType?.type === 'rem' ? remAndType.rem._id : remId;
  useEffect(() => {
    if (remId && drawnRemId) void plugin.storage.setSession(queueShownDocumentKey, { itemId: remId, documentId: drawnRemId });
  }, [remId, drawnRemId, plugin]);

  useEffect(() => {
    // The identity of the incremental item in the queue is `remId`: RemNote's own rem
    // for this slot (ctx.remId), or the rem a 🔄 swap put in its place (Deviation 16).
    // remAndType tells us WHAT to display, but remId tells us WHO we are.
    const incrementalRemId = remId;
    // FORK (2026-12-26): its name is out once it can be drawn, not while its type is still being looked up.
    // The queue's keys act on the Rem this names, and for that moment it was one nobody had seen.
    if (!remId || remAndType === null || remAndType?.shownRemId === remId) {
      setCurrentIncrementalRem(plugin, incrementalRemId);
    }

    const resolvedType = remAndType?.type;
    plugin.storage.setSession(currentIncrementalRemTypeKey, resolvedType);

    // For highlights, we still need to identify the specific extract.
    const activeHighlight = (resolvedType === 'pdf-highlight' || resolvedType === 'html-highlight')
      ? (remAndType as any).extract?._id
      : null;
    plugin.storage.setSession(activeHighlightIdKey, activeHighlight);

    // Publish the host document ID (PDF/HTML source Rem) so the notes sidebar
    // can discover related IncRems for highlight types.
    const hostDocId = (resolvedType === 'pdf-highlight' || resolvedType === 'html-highlight'
      || resolvedType === 'pdf' || resolvedType === 'html')
      ? remAndType!.rem._id
      : null;
    plugin.storage.setSession(currentHostDocumentIdKey, hostDocId);

    console.log('[QueueComponent] useEffect publishing session signals:', {
      incrementalRemId,
      resolvedType,
      activeHighlight,
      hostDocId,
      remAndTypeIsNull: remAndType === null,
      remAndTypeIsUndefined: remAndType === undefined,
    });

    if (remAndType === null) {
      // FORK (2026-08-14, bug-hunt #18): at most ONE auto-advance per widget
      // instance. This effect and the powerup one below both derive from the same
      // `rp.rem.findOne(remId)`: when the current item's Rem is deleted mid-
      // session, `remAndType` resolves null AND `hasIncrementalPowerup` resolves
      // false, in the same render — so both fired and the queue skipped the
      // deleted item AND the next card, unreviewed. The render-level bail comes
      // too late; the effects have already run.
      if (autoAdvancedRef.current) return;
      autoAdvancedRef.current = true;
      plugin.queue.removeCurrentCardFromQueue(false);
    }

    return () => {
      console.log('[QueueComponent] useEffect CLEANUP - clearing hostDocId + remType');
      plugin.storage.setSession(currentHostDocumentIdKey, null);
      plugin.storage.setSession(currentIncrementalRemTypeKey, undefined);
    };
  }, [remId, remAndType, plugin]);

  const shouldRenderEditorForRemType = useRunAsync(async () => {
    if (remAndType?.type !== 'rem') {
      return false;
    }
    // FORK (2026-08-14): filter by OUR manifest id, not upstream's.
    //
    // The intent is "is any OTHER plugin claiming this Flashcard slot?" — so the
    // filter has to drop THIS plugin's own widget. Upstream hardcodes
    // 'incremental-everything'; this fork's id is 'incremental-everything-mo'
    // (Deviation 1), so the filter matched nothing, our own widget counted as a
    // foreign one, and the check below could conclude the slot was taken —
    // making line ~293 render NOTHING for a plain rem-type IncRem.
    //
    // Second instance of the hardcoded-upstream-id bug found alongside the
    // GetNextCard `pluginId` (see register/callbacks.ts).
    // The `|| forkPluginId` fallback matters as much as the id itself: both SDK
    // properties are typed `| undefined`, and if both were empty here the filter
    // would keep EVERY widget, `widgetsAtLocation.length === 0` would be false, and
    // the render bail below would blank the queue body for every rem-type IncRem —
    // a strictly worse failure than the upstream-id bug this line fixes.
    // register/callbacks.ts already defends this way; keep the two in step.
    const ownPluginId = plugin.manifest?.id || plugin.id || forkPluginId;
    // FORK (2026-08-15, review): fail OPEN, not closed.
    //
    // A rejected getWidgetsAtLocation used to propagate out of this tracker, leaving
    // shouldRenderEditorForRemType undefined forever — and the render bail below
    // treats anything falsy as "another plugin owns this slot", so the queue body
    // went permanently blank for every rem-type IncRem, with no error and no retry.
    // Rendering our own body when the probe fails is the safe direction: the worst
    // case is two widgets in one slot, versus showing the user nothing at all.
    let widgetsAtLocation;
    try {
      widgetsAtLocation = await plugin.widget.getWidgetsAtLocation(
        WidgetLocation.Flashcard,
        remAndType.rem._id
      );
    } catch (err) {
      console.warn('[queue] getWidgetsAtLocation failed — rendering our own body', err);
      return true;
    }
    return (widgetsAtLocation || []).filter((w) => w.pluginId !== ownPluginId).length === 0;
  }, [remAndType?.type, remAndType?.rem?._id, plugin]);

  // FORK (2026-08-14, bug-hunt #54): the effect that used to live here wrote
  // `shouldHideIncEverythingKey` on every card and cleared it on unmount. Nothing
  // in the codebase ever read that key (verified: 2 writes, 0 reads), so it was
  // pure per-card session-storage churn. The `shouldRenderEditorForRemType`
  // tracker above is NOT dead and stays — the render bail further down depends on
  // it.

  // Track if this Rem still has the incremental powerup.
  // When a user presses "Dismiss", the powerup is removed and we should proactively advance.
  const hasIncrementalPowerup = useTrackerPlugin((rp) => untilAnswered('the tag of the item', async () => { // FORK (2026-12-28)
    if (!remId) return true; // Default true while loading to prevent premature skips
    const rem = await rp.rem.findOne(remId);
    if (!rem) return false;
    return await rem.hasPowerup(powerupCode);
  }), [remId]);

  // If the powerup goes missing while we're mounted, immediately advance the queue.
  // FORK (2026-12-31): but not from a dismissed item that one has gone back to, in a slot where Another had put it: Previous led
  // nowhere. It is said there, with "Bring it back" in the answer row (components/DismissedItem.tsx).
  const [dismissedShown, setDismissedShown] = useState<string | undefined>();
  useEffect(() => {
    if (hasIncrementalPowerup !== false || !remId) return;
    let cancelled = false;
    (async () => {
      const goneBackTo = await plugin.queue
        .inLookbackMode()
        .then(async (back) => !!back && !!(await (await plugin.rem.findOne(remId))?.hasPowerup(dismissedPowerupCode)))
        .catch(() => false);
      if (cancelled) return;
      if (goneBackTo) return setDismissedShown(remId);
      // FORK (#18): shares the one-advance guard with the effect above.
      if (autoAdvancedRef.current) return;
      autoAdvancedRef.current = true;
      plugin.queue.removeCurrentCardFromQueue(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [hasIncrementalPowerup, plugin]);

  // FORK (2026-08-14): items that are no longer due are SHOWN, not skipped.
  //
  // This used to be a due-on-encounter effect calling removeCurrentCardFromQueue()
  // whenever an item's freshly-read nextRepDate had moved into the future — a stale
  // queue entry (reviewed on another device mid-session) or an item revisited with
  // Previous. It needed a one-shot `queueBackNavKey` session flag so that going back
  // did not instantly skip the item you had just returned to.
  //
  // Silently advancing hides information: you cannot tell a stale entry from an item
  // that was never in the queue. The answer buttons now detect the same condition
  // (Date.now() < incRemInfo.nextRepDate) and render an 'already processed' state —
  // the item stays visible, showing when it is next due, with a schedule-neutral row
  // (Previous · Open · Next — DEVIATIONS.md, Deviation 8).
  // The back-nav flag is gone with it. Since 2026-12-07 an item reviewed elsewhere is skipped
  // again when RemNote shows it in its normal course (the effect after the repeat check above),
  // telling lookback mode from Previous by asking RemNote — not by a flag — and with a toast.

  // FORK (2026-12-25): upstream resets its view mode here as well; ours is not a state (`viewMode`, below).
  useEffect(() => {
    setSourceDocName(undefined);
  }, [remId]);

  // Load source document name for highlights
  useEffect(() => {
    let cancelled = false; // FORK (2026-12-26): an answer for the item before this one is not this one's
    const loadSourceDocName = async () => {
      if (remAndType?.type === 'pdf-highlight' || remAndType?.type === 'html-highlight') {
        const docRem = remAndType.rem;
        if (docRem?.text) {
          const name = await safeRemTextToString(plugin, docRem.text);
          if (!cancelled) setSourceDocName(name.slice(0, 50) + (name.length > 50 ? '...' : ''));
        }
      }
    };
    loadSourceDocName();
    return () => {
      cancelled = true;
    };
  }, [remAndType, plugin]);

  // The isolated card view is supported for highlights AND regular rems.
  // The user setting controls the DEFAULT view; the user can always toggle.
  const isHighlightType = remAndType?.type === 'pdf-highlight' || remAndType?.type === 'html-highlight';
  const isRemType = remAndType?.type === 'rem';
  const supportsIsolated = isHighlightType || isRemType;

  // FORK (2026-12-25, both reproduced live): worked out while drawing, from the item that is drawn.
  // Upstream keeps the view in a state that an effect fills one render after the item is known:
  //  - For that one render the branches below drew the Rem's own view, and RemNote's document, once
  //    asked for, stays on the page when its component goes before RemNote has answered
  //    (MIN_OVERLAY_LIFETIME_MS in ExtractViewer.tsx). It lay on top of the card of every highlight.
  //  - After Another the effect ran while the type known was still that of the item set aside, so a
  //    highlight came up in the full view and a plain Rem in the card.
  // Undefined: not known yet, and nothing is drawn.
  const viewMode: ViewMode | undefined =
    !remAndType || (supportsIsolated && isolatedMode === undefined)
      ? undefined
      : pickedView?.remId === remAndType.shownRemId
      ? pickedView.mode
      : supportsIsolated && (isHighlightType ? isolatedDefaultForHighlight : isolatedDefaultForRem)
      ? 'isolated'
      : 'context';
  const setViewMode = (mode: ViewMode) => {
    if (remAndType) setPickedView({ remId: remAndType.shownRemId, mode });
  };

  const shouldShowIsolated = viewMode === 'isolated' && supportsIsolated;
  // FORK (2026-10-11): the "← Back to isolated view" button is off (FORK_FEATURES).
  const showBackToIsolated = viewMode === 'context' && supportsIsolated && FORK_FEATURES.isolatedViewBackButton;

  // Trigger a single spark when entering context view for items that support isolated view
  useEffect(() => {
    if (showBackToIsolated) {
      setShowSpark(true);
      const timer = setTimeout(() => setShowSpark(false), 1800);
      return () => clearTimeout(timer);
    }
    setShowSpark(false);
  }, [showBackToIsolated]);

  // FORK (b01355e sync): upstream moves a plain Rem's "Back to isolated view" into its Extract
  // Viewer's header in a pane narrower than 520 px (`narrow`, `backInHeader`, the viewer's
  // `headerAction`). Not taken: the fork's ExtractViewer has no header slot, and the button is
  // off here anyway (FORK_FEATURES.isolatedViewBackButton).

  // AFTER ALL HOOKS, NOW you can return early
  if (!remId) return null;

  // If the powerup is gone, this widget should NOT be rendering anything that covers the flashcard.
  if (hasIncrementalPowerup === false) return dismissedShown === remId ? <DismissedNotice remId={remId} /> : null; // FORK (2026-12-31)

  if (remAndType?.type === 'rem' && !shouldRenderEditorForRemType) return null;

  // Get the rem to display in isolated view (highlights and rems)
  const getIsolatedRem = () => {
    if (!remAndType) return null;
    if (isHighlightType) {
      return (remAndType as any).extract;
    }
    if (isRemType) {
      return remAndType.rem;
    }
    return null;
  };

  const isolatedRem = getIsolatedRem();

  // FORK (2026-10-11): a button floating in the top-right corner (below) covers the right
  // end of ExtractViewer's breadcrumb row; the row keeps clear of it, so the crumbs fold to
  // the width that can be seen. The isolated-view button measured 159 px wide, 12 px from
  // the edge.
  const topRightClearance = showBackToIsolated ? 176 : offerOutlineToggle ? 150 : 0;

  return (
    <div className="incremental-everything-element" style={{ height: '100%' }}>
      <div
        className="box-border p-2"
        style={{ height: `100vh`, position: 'relative', ...M1_CONTAINER_STYLE /* MOBILE-EXPERIMENT M1 */ }}
        // FORK (2026-10-11, review, reproduced live): a click in the 8 px margin around the item
        // lands on this container, and left keyboard focus inside the plugin
        // (lib/keep_focus_with_remnote.ts). Only a click on the container itself — the viewers
        // inside handle their own surfaces, and the video players must keep theirs.
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) keepFocusWithRemNote.onMouseDown(e);
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) keepFocusWithRemNote.onClick(e);
        }}
      >
        {showBackToIsolated && (
          <div style={{ position: 'absolute', top: 12, right: 12, zIndex: 10 }}>
            <style>{`
              .inc-back-btn {
                --inc-spark-strong: rgba(96, 165, 250, 0.50);
                --inc-spark-faint: rgba(96, 165, 250, 0);
              }
              @media (prefers-color-scheme: dark) {
                .inc-back-btn {
                  --inc-spark-strong: rgba(110, 231, 183, 0.70);
                  --inc-spark-faint: rgba(110, 231, 183, 0);
                  color: var(--rn-clr-content-primary, #e2e8f0);
                  border-color: var(--rn-clr-border-primary, #334155);
                  background-color: var(--rn-clr-background-secondary, #0f172a);
                }
              }
              @keyframes incSpark {
                0% { box-shadow: 0 0 0 0 var(--inc-spark-strong, rgba(96,165,250,0.45)); }
                70% { box-shadow: 0 0 0 14px var(--inc-spark-faint, rgba(96,165,250,0)); }
                100% { box-shadow: 0 0 0 0 var(--inc-spark-faint, rgba(96,165,250,0)); }
              }
            `}</style>
            <button
              className="inc-back-btn"
              onClick={() => setViewMode('isolated')}
              style={{
                padding: '6px 10px',
                borderRadius: 6,
                border: `1px solid var(--rn-clr-border-primary, #e2e8f0)`,
                backgroundColor: 'var(--rn-clr-background-primary, #ffffff)',
                color: 'var(--rn-clr-content-secondary, #475569)',
                cursor: 'pointer',
                fontSize: 12,
                fontWeight: 600,
                boxShadow: '0 2px 8px rgba(0,0,0,0.12)',
                animation: showSpark ? 'incSpark 1.5s ease-out 1' : 'none'
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.backgroundColor = 'var(--rn-clr-background-tertiary, #f1f5f9)';
                e.currentTarget.style.borderColor = 'var(--rn-clr-border-secondary, #cbd5e1)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.backgroundColor = 'var(--rn-clr-background-primary, #ffffff)';
                e.currentTarget.style.borderColor = 'var(--rn-clr-border-primary, #e2e8f0)';
              }}
            >
              ← Back to isolated view
            </button>
          </div>
        )}
        {offerOutlineToggle && (
          <div style={{ position: 'absolute', top: 12, right: 12, zIndex: 10 }}>
            <button
              onClick={() => setOutlineView((v) => !v)}
              style={{
                padding: '6px 10px',
                borderRadius: 6,
                border: `1px solid var(--rn-clr-border-primary, #e2e8f0)`,
                backgroundColor: 'var(--rn-clr-background-primary, #ffffff)',
                color: 'var(--rn-clr-content-secondary, #475569)',
                cursor: 'pointer',
                fontSize: 12,
                fontWeight: 600,
                boxShadow: '0 2px 8px rgba(0,0,0,0.12)',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.backgroundColor = 'var(--rn-clr-background-tertiary, #f1f5f9)';
                e.currentTarget.style.borderColor = 'var(--rn-clr-border-secondary, #cbd5e1)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.backgroundColor = 'var(--rn-clr-background-primary, #ffffff)';
                e.currentTarget.style.borderColor = 'var(--rn-clr-border-primary, #e2e8f0)';
              }}
              title={outlineView
                ? 'Switch back to the PDF/HTML reader'
                : 'Switch to the outline view to see your notes and the read point (without leaving the queue)'}
            >
              {outlineView ? '📄 Read document' : '📑 View outline'}
            </button>
          </div>
        )}
        {!remAndType || viewMode === undefined ? null : shouldShowIsolated && isolatedRem ? (
          <IsolatedCardViewer
            rem={isolatedRem}
            plugin={plugin}
            sourceDocumentName={isHighlightType ? sourceDocName : undefined}
            sourceDocumentId={isHighlightType ? remAndType.rem._id : undefined}
            sourceType={remAndType.type}
            onViewInContext={supportsIsolated ? () => setViewMode('context') : undefined}
          />
        ) : remAndType.type === 'pdf' ||
          remAndType.type === 'html' ||
          remAndType.type === 'pdf-highlight' ||
          remAndType.type === 'html-highlight' ? (
          // Hybrid toggle: flip a PDF/HTML reading card to its outline (read-only
          // ExtractViewer on the IncRem) when the user has chosen the outline view.
          !FORK_FEATURES.pdfReader ? (
            // FORK (Deviation 13): reader disabled — the rem outline is the
            // terminal branch for ALL reading types, including highlight types
            // that fell through the isolated view. Null until the IncRem
            // resolves (avoids a one-frame flash).
            incRemRem ? <ExtractViewer rem={incRemRem} plugin={plugin} topRightClearance={topRightClearance} /> : null
          ) : offerOutlineToggle && outlineView ? (
            // Render nothing until the IncRem resolves rather than falling through
            // to the Reader — otherwise the PDF flashes for a frame on every card.
            incRemRem ? <ExtractViewer rem={incRemRem} plugin={plugin} topRightClearance={topRightClearance} /> : null
          ) : (
            <Reader actionItem={remAndType} queueIncRemId={remId} />
          )
        ) : !FORK_FEATURES.videoSurface &&
          (remAndType.type === 'youtube' ||
            remAndType.type === 'youtube-highlight' ||
            remAndType.type === 'local-video' ||
            remAndType.type === 'local-video-highlight') ? (
          // FORK (10297b3 sync, Deviation 13 — `videoSurface`, off): upstream's rebuilt video
          // players are not mounted. Its YouTube player cannot run inside a plugin frame any
          // more, so it CREATES a document in the knowledge base ("▶️ Incremental RemNote video
          // player", with an Embed Website child whose URL and size slots it rewrites) and loads
          // a page hosted on upstream's site in it; the viewers also probe upstream's local
          // helper on localhost. None of that without the owner's say: a YouTube-link item, a
          // Video Extract and a local video are shown as the Rem, like every other item here
          // (Deviation 11). A RemNote video Rem never gets here while the gate is off — it is
          // type 'video' (lib/incremental_rem/action_items.ts) and plays in RemNote's own
          // player below, as before the sync. Null until the IncRem resolves.
          incRemRem ? <ExtractViewer rem={incRemRem} plugin={plugin} topRightClearance={topRightClearance} /> : null
        ) : remAndType.type === 'youtube' ? (
          !remAndType.nativeAvailable ? (
            <VideoViewer actionItem={remAndType} />
          ) : activeVideoPlayer === undefined ? null : activeVideoPlayer === 'remnote' ? (
            <NativeVideoViewer
              actionItem={remAndType}
              url={remAndType.url}
              onSwitchPlayer={() => setVideoPlayer('plugin')}
            />
          ) : (
            <VideoViewer actionItem={remAndType} onSwitchPlayer={() => setVideoPlayer('remnote')} />
          )
        ) : remAndType.type === 'youtube-highlight' ? (
          // An extract opens in the plugin's player, which stops at its end,
          // whatever the default player for whole videos.
          remAndType.nativeAvailable && videoPlayer === 'remnote' ? (
            <NativeVideoViewer
              actionItem={remAndType}
              url={remAndType.url}
              segment={{ start: remAndType.startTime, end: remAndType.endTime }}
              extractId={remAndType.extract._id}
              onSwitchPlayer={() => setVideoPlayer('plugin')}
            />
          ) : (
            <VideoExtractViewer
              actionItem={remAndType}
              onSwitchPlayer={remAndType.nativeAvailable ? () => setVideoPlayer('remnote') : undefined}
            />
          )
        ) : remAndType.type === 'local-video' || remAndType.type === 'local-video-highlight' ? (
          <LocalVideoViewer actionItem={remAndType} />
        ) : remAndType.type === 'video' ? (
          <NativeVideoViewer actionItem={remAndType} />
        ) : remAndType.type === 'rem' ? (
          <ExtractViewer rem={remAndType.rem} itemId={remId} plugin={plugin} topRightClearance={topRightClearance} />
        ) : null}
      </div>
    </div>
  );
}

renderWidget(withHoverTips(QueueComponent));
