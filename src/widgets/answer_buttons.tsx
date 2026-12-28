import {
  renderWidget,
  usePlugin,
  useTrackerPlugin,
  WidgetLocation,
} from '@remnote/plugin-sdk';
import { withHoverTips } from '../components/HoverTipLayer';
import { priorityColor as colorForPriority, usePriorityColorScale } from '../components/priorityColor'; // 10297b3 sync
import React, { useMemo, useRef, useState, useLayoutEffect, useEffect } from 'react';
import * as _ from 'remeda';
import dayjs from 'dayjs';
import { IncrementalRep, repCountsForScheduling } from '../lib/incremental_rem/types';
import { priorityStampFor } from '../lib/incremental_rem/types';
import { NextRepTime } from '../components/NextRepTime';
import { inDaysText } from '../lib/calendar_days'; // FORK (2026-12-23, R-046)
import { SplitButton } from '../components/buttons/SplitButton';
import { remInSlot, requestAnotherIncRem, NO_OTHER_ITEM_MESSAGE, ANOTHER_TIMEOUT_MESSAGE } from '../lib/queue_swap'; // FORK (Deviation 16)
import { isPhone, keepBorderVariableUndefinedOffPhone, keepPageSeeThroughOnPhone } from '../lib/phone'; // FORK (2026-11-14): the phone's icon rows
// FORK (2026-11-14): fallback values for RemNote's --rn-clr-* variables, which never reach a
// plugin frame on iOS (as in queue_info_bar). Without them the buttons have no background
// and the grey ones are black — unreadable in dark mode. Zero specificity: RemNote's own
// stylesheets win wherever they load, so desktop is unchanged — but for the one variable
// RemNote does not define, which `keepBorderVariableUndefinedOffPhone()` below takes care of.
import '../rn_theme_vars.css';
import {
  AnotherIcon,
  BookmarkIcon,
  DismissIcon,
  HelpIcon,
  LinkIcon,
  LocateIcon,
  NewTabIcon,
  NextIcon,
  NoteIcon,
  OpenIcon,
  OptionsIcon,
  PreviousIcon,
  PriorityIcon,
  RescheduleIcon,
  ReviewInEditorIcon,
  SkipIcon,
} from '../components/buttons/AnswerIcons'; // FORK (2026-11-14; 2026-11-21: desktop too)

// Granular offset picker opened by the Reschedule button: a number stepper + a
// Days/Weeks/Months unit toggle in one row below the button row (same visual convention
// as the Options row), and under it the three things the chosen date can do — Next
// (record the review with it), Open (the same, then open the Rem) and Skip (move the date,
// no review). FORK (2026-11-21, owner request): until then each of Next, Open and Skip had
// a ▼ that opened the picker for its own action.
type OffsetUnit = 'days' | 'weeks' | 'months';

// FORK (2026-11-14, owner request): on a phone every button of the answer rows is an icon,
// with no words, so that the buttons take the least room — the main row fits on one line
// (it took three). `phoneShare(n)` is a main-row button's share of that line;
// `PHONE_ICON_BUTTON` is a button of fixed size, used where the line has room to spare.
// FORK (2026-11-21, owner: "Add the mobile icons to web as well so they become familiar"): on
// a computer each button shows the same icon over its word (Next: beside its word and date),
// and the buttons are as wide as their words, not a fixed 95 px — so the row, with one
// button more, is about as wide as before.
const PHONE_BUTTON_HEIGHT = 44;
const ICON_SIZE = isPhone ? 20 : 17;
const OPTION_ICON_SIZE = isPhone ? 20 : 16;
const phoneShare = (grow = 1): React.CSSProperties => ({
  flex: `${grow} 1 0`,
  minWidth: 0,
  width: 'auto',
  height: PHONE_BUTTON_HEIGHT,
  padding: 0,
  gap: 1,
});
const PHONE_ICON_BUTTON: React.CSSProperties = {
  minWidth: 0,
  width: 48,
  height: PHONE_BUTTON_HEIGHT,
  padding: 0,
  flexShrink: 0,
};
/** A main-row button on a computer: its width follows its word (the base button's is 88 px). */
const DESKTOP_BUTTON: React.CSSProperties = { minWidth: 64, padding: '4px 10px', gap: 2 };
// FORK (2026-11-24, owner request: "another should be in the middle, maybe make the items on the
// right of it only icons"): the main row is three parts — Previous, Next, Open | Another |
// Reschedule, Dismiss, Options, Skip — and the two sides share the row's width equally, so
// Another stands in the middle whenever each side fits in its half (otherwise it moves aside
// just enough, and below that the right side wraps under, as the whole row used to). On a
// computer the buttons right of Another show their icon alone, a little larger; their name
// starts their tooltip, which is kept to one line so that the hover tip fits in this frame.
const DESKTOP_ICON_BUTTON: React.CSSProperties = { minWidth: 0, width: 48, padding: 0, gap: 0 };
const SIDE_ICON_SIZE = 20;
const rowSide = (side: 'left' | 'right'): React.CSSProperties =>
  isPhone
    ? { flex: '1 1 0', minWidth: 0, display: 'flex', gap: '4px', alignItems: 'stretch' }
    : {
        flex: '1 1 0',
        display: 'flex',
        gap: '8px',
        alignItems: 'center',
        justifyContent: side === 'left' ? 'flex-end' : 'flex-start',
      };

const OFFSET_UNITS: { unit: OffsetUnit; label: string }[] = [
  { unit: 'days', label: 'Days' },
  { unit: 'weeks', label: 'Weeks' },
  { unit: 'months', label: 'Months' },
];
// Calendar-aware conversion: months use real month lengths, not 30-day blocks.
const offsetToDays = (value: number, unit: OffsetUnit): number => {
  const today = dayjs().startOf('day');
  const target =
    unit === 'days' ? today.add(value, 'day')
    : unit === 'weeks' ? today.add(value * 7, 'day')
    : today.add(value, 'month');
  return Math.max(1, target.diff(today, 'day'));
};
import { Button } from '../components/buttons/Button';
import { getButtonStyles } from '../components/buttons/styles';
import {
  allIncrementalRemKey,
  allIncrementalRemSlimKey,
  powerupCode,
  activeHighlightIdKey,
  currentIncrementalRemTypeKey,
  displayPriorityShieldId,
  displayWeightedShieldId,
  seenRemInSessionKey,
  queueSessionCacheKey,
  priorityCalcScopeRemIdsKey,
  incremReviewStartTimeKey,
  queueInfoBarModeId,
  queueDistributionOnMobileId,
  isMobileDeviceKey,
  queueSlotSwapKey, // FORK (Deviation 16)
  QueueSlotSwap,
  queueRowActionKey, // FORK (2026-12-23, R-029)
  QueueRowAction,
  queueDismissalKey, // FORK (2026-12-28)
  QueueDismissal,
  remnoteEnvironmentId, // FORK (2026-11-21): Open's new tab
  rotationWeekendId, // FORK (2026-11-21): which days a Rotation's weekend is
} from '../lib/consts';
import { getIncrementalRemFromRem, handleNextRepetitionClick, handleNextRepetitionManualOffset, rescheduleWithoutReview, requestQueueDashboardRefocus } from '../lib/incremental_rem';
import { parseRotation, describeRotation, ROTATION_HELP_SHORT } from '../lib/rotation'; // FORK (2026-11-14): Rotation in plain language
import { removeIncrementalRemCache } from '../lib/incremental_rem/cache';
import { IncrementalRem } from '../lib/incremental_rem';
import type { SlimIncRem } from '../lib/incremental_rem/cache';
import { percentileToHslColor, calculateRelativePercentile, calculateVolumeBasedPercentile, calculateWeightedShield } from '../lib/utils';
import { getActivePdfForIncRem, findHTMLinRem, addPageToHistory, getPageHistory, getIncrementalReadingPosition, resolveSessionBookmarkCarry } from '../lib/pdfUtils';
import { FORK_FEATURES } from '../lib/fork_gates';
import {
  QueueDistribution,
  shouldShowQueueInfoBar,
  getQueueInfoBarStyle,
  QUEUE_INFO_BAR_OUTER_PADDING,
  QUEUE_PRIORITY_NEUTRAL_COLOR,
} from '../components/QueueDistribution';
import { remTitleEndsWithOpenLinkTag, extractExternalHttpUrlsFromRem, remDocumentUrl } from '../lib/open_editor_link_tag';
import { getRemReadPoint } from '../lib/remReadPoint';
import { resolveRemTextForBreadcrumb } from '../lib/richTextRemRefs';
import { QueueSessionCache } from '../lib/card_priority';
import { WeightedShieldTooltip } from '../components';
import { shouldUseLightMode } from '../lib/mobileUtils';
import { getHtmlSourceUrl } from '../lib/incRemHelpers';
import { openFromQueue } from '../lib/open_from_queue'; // FORK (2026-12-23)
import { transferToDismissed } from '../lib/dismissed';
import { setPendingReviewNote, getPendingReviewNote, MAX_NOTE_LENGTH } from '../lib/history_notes';
import { addToIncrementalHistory } from '../lib/history_utils';
import { handleReviewInEditorRem } from '../lib/review_actions';

import { handleCardPriorityInheritance } from '../lib/card_priority/card_priority_inheritance';
import { IE_DOCS_BASE_URL, useIESetting } from '../lib/settings';
import { handFocusBackToRemNote } from '../lib/keep_focus_with_remnote'; // FORK (2026-10-11)
import { sayNotSaved } from '../lib/notice'; // FORK (2026-12-26)
import { untilAnswered } from '../lib/track'; // FORK (2026-12-28)

// FORK (2026-11-15, review): see lib/phone.ts — off the phone this frame keeps the borders it had.
keepBorderVariableUndefinedOffPhone();
keepPageSeeThroughOnPhone(); // FORK (2026-12-23)

export function AnswerButtons() {
  const plugin = usePlugin();
  const [showAdvancedOptions, setShowAdvancedOptions] = useState(false);
  // Whether the Reschedule button has the offset picker open.
  const [offsetRowOpen, setOffsetRowOpen] = useState(false);
  // Granular picker value — remembered across opens within this card.
  const [offsetValue, setOffsetValue] = useState(1);
  const [offsetUnit, setOffsetUnit] = useState<OffsetUnit>('days');

  // Separate lightweight trackers for UI state
  // Undefined until the mode is known, so that neither list below is read for the
  // wrong mode first.
  const lightMode = useTrackerPlugin(
    async (rp) => await shouldUseLightMode(rp),
    []
  );
  const useLightMode = lightMode || false;

  // Light Mode shows one figure from this list, the IncRem's rank in the KB, which
  // needs only ids and priorities: the slim list, about a tenth of the full one's
  // ~8 MB. This widget mounts again for every Incremental Rem in the queue. The cast
  // holds because nothing reachable in Light Mode reads another field.
  // (Ported from upstream v1.0.295 at the 87789a0 sync. Here the rank only colours the info
  // bar's edge until the priority colour map exists.)
  const allIncRems = useTrackerPlugin(
    async (rp) => {
      if (lightMode === undefined) return undefined;
      if (lightMode) {
        const slim = await rp.storage.getSession<SlimIncRem[]>(allIncrementalRemSlimKey);
        if (slim) return slim as IncrementalRem[];
      }
      return await rp.storage.getSession<IncrementalRem[]>(allIncrementalRemKey);
    },
    [lightMode]
  ) || [];

  const shouldDisplayShield = useIESetting(displayPriorityShieldId);
  const shouldDisplayWeightedShield = useIESetting(displayWeightedShieldId);
  // FORK (2026-11-21): www or beta, for Open's new tab when the frame cannot see RemNote's
  // site (remDocumentUrl). A hook, so above the early returns.
  const remnoteEnvironment = useIESetting(remnoteEnvironmentId);
  // FORK (2026-11-21): which days a Rotation's "weekends" are — its tooltip's words. A hook too.
  const rotationWeekend = useIESetting(rotationWeekendId);

  // FORK (2026-08-14, bug-hunt #5/#6): row-level in-flight lock for every action
  // that mutates the rem or advances the queue.
  //
  // Each of these does several sequential IPC round trips before its destructive
  // step, and nothing used to disable the row meanwhile — so a second press
  // re-entered with the same captured `incRemInfo`. On Dismiss that appended the
  // rem's whole history to the Dismissed powerup a SECOND time (its
  // `alreadyDismissed` merge branch) and consumed the next card unreviewed. Next
  // is worse-timed still: `handleNextRepetitionClick` awaits a `sleep(150)`
  // before advancing.
  //
  // The whole ROW locks, not each button: these actions all mutate the same rem
  // and then tear the widget down, so Dismiss-then-Next is as damaging as
  // Dismiss-twice. `busyRef` is the guard (synchronous, so it wins the race
  // between two clicks in the same tick); `isBusy` only drives the disabled
  // styling. MUST stay above the early returns — Rules of Hooks.
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const [isBusy, setIsBusy] = useState(false);
  useEffect(() => () => { mountedRef.current = false; }, []);
  // FORK (Deviation 16): the rem this row currently acts on, for the 🔄 button to wait
  // on — set each render below, right after baseData resolves.
  const shownRemIdRef = useRef<string | undefined>(undefined);

  /** Runs `fn` unless another row action is in flight; otherwise drops the press. */
  const runExclusive = async (fn: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setIsBusy(true);
    // FORK (2026-12-23, R-029, reproduced live): names this Rem for the keyboard shortcuts, which run
    // in another frame — an Opt+T pressed while Next was saving here reviewed and advanced as well.
    // NOT awaited: `fn` must start in the click's own tick, or the browser blocks Open's new tab.
    const shownRemId = shownRemIdRef.current;
    if (shownRemId) {
      const mark: QueueRowAction = { remId: shownRemId, at: Date.now() };
      void plugin.storage.setSession(queueRowActionKey, mark).catch(() => {});
    }
    try {
      await fn();
    } catch (e) {
      console.error('[AnswerButtons] action failed', e);
      // (2026-12-26) It ended in the console only, and the item stood there as if nothing had been pressed.
      void sayNotSaved(plugin, 'RemNote did not take that change, so this item stays here. Please try again.', e);
    } finally {
      busyRef.current = false;
      // Never reached when the action took this frame with it: the reader ignores a mark older
      // than the queue's last advance (lib/queue_item_on_screen.ts).
      void plugin.storage.setSession(queueRowActionKey, null).catch(() => {});
      // Most of these destroy the sandbox before resolving, so this often never
      // runs; the mounted check keeps the survivors from setting state on an
      // unmounted tree.
      if (mountedRef.current) setIsBusy(false);
    }
  };

  // FORK (Deviation 14): the info bar's visibility setting. isMobile drives the
  // 'allExceptMobile' option; this is an IncRem bar, so isIncRem is true.
  // MUST stay in the hooks section ABOVE the early returns below (Rules of
  // Hooks) — placing these beside the render code silently kills the widget.
  const infoBarMode = useIESetting(queueInfoBarModeId);
  const isMobileDevice =
    useTrackerPlugin(async (rp) => !!(await rp.storage.getSession<boolean>(isMobileDeviceKey)), []) ??
    false;
  const showInfoBar = shouldShowQueueInfoBar(infoBarMode, true, isMobileDevice);
  // FORK (2026-11-21, owner request): the bar's priority distribution can be left out on a
  // mobile device (setting "Priority Distribution on Mobile"); the reps and time stay.
  const distributionOnMobile = useIESetting(queueDistributionOnMobileId);
  const showDistribution = !isMobileDevice || distributionOnMobile !== false;

  // FORK (2026-08-14, bug-hunt #29): these trackers feed ONLY buttons behind
  // FORK_FEATURES flags that are false, so every card paid for reads whose
  // results nothing could render. Short-circuit inside the tracker rather than
  // deleting it — the hook must still run (Rules of Hooks) and the code revives
  // by flipping the flag.
  const activeHighlightId = useTrackerPlugin(
    (rp) =>
      FORK_FEATURES.pdfReader
        ? rp.storage.getSession<string | null>(activeHighlightIdKey)
        : Promise.resolve(null),
    []
  );

  const remType = useTrackerPlugin(
    (rp) => rp.storage.getSession<string | null>(currentIncrementalRemTypeKey),
    []
  );

  const scopeRemIds = useTrackerPlugin(
    (rp) =>
      FORK_FEATURES.shields
        ? rp.storage.getSession<string[] | null>(priorityCalcScopeRemIdsKey)
        : Promise.resolve(null),
    []
  );

  // FORK (2026-12-28, lib/track.ts): asked again when RemNote refuses a call. The row said "Loading..." for this item
  // and for the next one Another put here, and on a phone there was no way on but to leave the queue.
  const baseData = useTrackerPlugin((rp) => untilAnswered('the item of the answer row', async () => {
    const ctx = await rp.widget.getWidgetContext<WidgetLocation.FlashcardAnswerButtons>();
    if (!ctx?.remId) return null;

    // FORK (Deviation 16, 2026-10-10): after a 🔄 swap this RemNote slot shows a
    // different IncRem, and every action below must target the rem on screen. All
    // per-item resets in this widget key on baseData.rem._id, so they follow too.
    const slotSwap = await rp.storage.getSession<QueueSlotSwap | null>(queueSlotSwapKey);
    const rem = await rp.rem.findOne(remInSlot(ctx, slotSwap ?? null));
    if (!rem) return null;

    const incRemInfo = await getIncrementalRemFromRem(rp, rem);
    if (!incRemInfo) return null;

    return {
      ctx,
      rem,
      incRemInfo,
    };
  }), []);

  const sessionCacheData = useTrackerPlugin(async (rp) => {
    if (useLightMode || !baseData?.rem) {
      return null;
    }
    return await rp.storage.getSession<QueueSessionCache>(queueSessionCacheKey);
  }, [useLightMode, baseData?.rem?._id]);

  const coreData = baseData ? { ...baseData, sessionCache: sessionCacheData } : null;
  shownRemIdRef.current = baseData?.rem?._id; // FORK (Deviation 16)

  const shieldStatusAsync = useTrackerPlugin(async (rp) => {
    // FORK (Deviation 13): shields disabled — skip the whole computation.
    if (!FORK_FEATURES.shields) return null;
    if (useLightMode || !shouldDisplayShield || !coreData?.sessionCache) return null;

    const seenRemIds = (await rp.storage.getSession<string[]>(seenRemInSessionKey)) || [];

    const { sessionCache, rem } = coreData;
    const dueKb = sessionCache.dueIncRemsInKB || [];
    const unreviewedDueKb = dueKb.filter(
      (r) => !seenRemIds.includes(r.remId) || r.remId === rem._id
    );
    const topMissedInKb = _.minBy(unreviewedDueKb, (r) => r.priority);

    const dueDoc = sessionCache.dueIncRemsInScope || [];
    const unreviewedDueDoc = dueDoc.filter(
      (r) => !seenRemIds.includes(r.remId) || r.remId === rem._id
    );
    const topMissedInDoc = _.minBy(unreviewedDueDoc, (r) => r.priority);

    const kbPercentile = topMissedInKb ? calculateVolumeBasedPercentile(
      allIncRems,
      topMissedInKb.priority,
      (r) => !seenRemIds.includes(r.remId) || r.remId === rem._id
    ) : null;

    if (topMissedInKb) {
      // console.log(`[AnswerButtons] KB Shield: Priority ${topMissedInKb.priority}, Percentile ${kbPercentile}%, Universe ${allIncRems.length}`);
    }


    // DOC Shield Calculation
    let docPercentile: number | null = null;
    if (topMissedInDoc && scopeRemIds) {
      const scopeSet = new Set(scopeRemIds);
      const allIncRemsInScope = allIncRems.filter(r => scopeSet.has(r.remId));
      if (allIncRemsInScope.length > 0) {
        docPercentile = calculateVolumeBasedPercentile(
          allIncRemsInScope,
          topMissedInDoc.priority,
          (r) => !seenRemIds.includes(r.remId) || r.remId === rem._id
        );
        // console.log(`[AnswerButtons] Doc Shield: Priority ${topMissedInDoc.priority}, Percentile ${docPercentile}%, Universe ${allIncRemsInScope.length}`);
      }
    }

    // Weighted Shield Calculation
    let weightedKB: number | null = null;
    let weightedDoc: number | null = null;
    let docIncRems: IncrementalRem[] | null = null;

    if (shouldDisplayWeightedShield && allIncRems.length > 0) {
      weightedKB = calculateWeightedShield(
        allIncRems,
        (r) => Date.now() >= r.nextRepDate && (!seenRemIds.includes(r.remId) || r.remId === rem._id)
      );

      if (scopeRemIds) {
        const scopeSet2 = new Set(scopeRemIds);
        docIncRems = allIncRems.filter(r => scopeSet2.has(r.remId));
        if (docIncRems.length > 0) {
          weightedDoc = calculateWeightedShield(
            docIncRems,
            (r) => Date.now() >= r.nextRepDate && (!seenRemIds.includes(r.remId) || r.remId === rem._id)
          );
        }
      }
    }

    return {
      kb: topMissedInKb ? {
        absolute: topMissedInKb.priority,
        percentile: kbPercentile ?? null,
      } : null,
      doc: topMissedInDoc ? {
        absolute: topMissedInDoc.priority,
        percentile: docPercentile,
      } : null,
      weightedKB,
      weightedDoc,
      docIncRems,
      seenRemIds,
    };
  }, [shouldDisplayShield, shouldDisplayWeightedShield, coreData?.sessionCache, allIncRems, coreData?.rem?._id, useLightMode, scopeRemIds]);

  const htmlSourceUrl = useTrackerPlugin(async (rp) => {
    // console.log('[htmlSourceUrl] rem:', baseData?.rem?._id, 'remType:', remType);
    if (!baseData?.rem) return null;
    const type = await rp.storage.getSession<string | null>(currentIncrementalRemTypeKey);
    // console.log('[htmlSourceUrl] type from session:', type);
    if (type !== 'html' && type !== 'html-highlight') return null;
    const url = await getHtmlSourceUrl(rp, baseData.rem, type);
    // console.log('[htmlSourceUrl] found URL:', url);
    return url;
  }, [baseData?.rem?._id, remType]);

  // FORK (2026-12-28): both answers say whose they are. A tracker keeps its old answer until the new one is here, and
  // Open pressed right after Another opened the link of the item just set aside.
  const externalUrlsOf = useTrackerPlugin(async (rp) => {
    if (!baseData?.rem) return null;
    try {
      return { remId: baseData.rem._id, urls: await extractExternalHttpUrlsFromRem(rp, baseData.rem) };
    } catch (e) {
      console.error('[externalUrls] error:', e);
      return null;
    }
  }, [baseData?.rem]);
  const externalUrls = externalUrlsOf && externalUrlsOf.remId === baseData?.rem?._id ? externalUrlsOf.urls : [];

  /** Plain-text title ends with "(OpenLink)" (case-sensitive) — with extracted URLs, Open Editor skips the Rem document tab. */
  const openLinkTagOf = useTrackerPlugin(async (rp) => {
    if (!baseData?.rem) return null;
    return { remId: baseData.rem._id, ends: await remTitleEndsWithOpenLinkTag(rp, baseData.rem) };
  }, [baseData?.rem]);
  const remTitleEndsWithOpenLinkTagState = !!openLinkTagOf && openLinkTagOf.remId === baseData?.rem?._id && openLinkTagOf.ends;

  // Fetch the most recent bookmark highlightId for this IncRem (pdf or html doc reps).
  // Skipped for highlight reps — those auto-scroll to the highlight itself, no
  // separate bookmark concept applies.
  // FORK (#29): the costliest of the group — a multi-hop chain
  // (getActivePdfForIncRem -> getPageHistory) on every pdf/html card, consumed
  // only by the pdfReader-gated Scroll-to-Bookmark button.
  const bookmarkHighlightId = useTrackerPlugin(async (rp) => {
    if (!FORK_FEATURES.pdfReader) return null;
    if (!baseData?.rem) return null;
    const type = await rp.storage.getSession<string | null>(currentIncrementalRemTypeKey);
    if (type !== 'pdf' && type !== 'html') return null;

    const hostRem = type === 'pdf'
      ? await getActivePdfForIncRem(rp, baseData.rem)
      : await findHTMLinRem(rp, baseData.rem);
    if (!hostRem) return null;

    const history = await getPageHistory(rp, baseData.rem._id, hostRem._id);
    // Only use the highlight if the LAST entry carries a highlightId.
    // If a manual position was recorded after the highlight bookmark, the button
    // would scroll to a stale position, so we suppress it in that case.
    const lastEntry = history[history.length - 1];
    return lastEntry?.highlightId ?? null;
  }, [baseData?.rem?._id, remType]);

  // Read point on the IncRem's OWN outline (a bookmarked descendant rem). Only
  // surfaced for hybrid cards reviewed as a PDF/HTML source — pure rem-type cards
  // already show the read point in the ExtractViewer body. The in-queue reader
  // can't navigate to a descendant without leaving the queue, so this is an
  // informational chip that points the user to "Review in Editor" instead of
  // navigating. Also flags whether the read point is the most recent reading
  // action (vs the PDF/HTML bookmark).
  // FORK (#29): ~5-6 chained RPCs per pdf/html card (getSession ->
  // getRemReadPoint -> findOne -> resolveRemTextForBreadcrumb ->
  // getActivePdfForIncRem -> getPageHistory) for the readPoints-gated button.
  const remReadPointInfo = useTrackerPlugin(async (rp) => {
    if (!FORK_FEATURES.readPoints) return null;
    if (!baseData?.rem) return null;
    const type = await rp.storage.getSession<string | null>(currentIncrementalRemTypeKey);
    if (type !== 'pdf' && type !== 'html') return null;

    const entry = await getRemReadPoint(rp, baseData.rem._id);
    if (!entry?.highlightId) return null;

    const targetRem = await rp.rem.findOne(entry.highlightId);
    if (!targetRem) return null;
    const text = await resolveRemTextForBreadcrumb(rp, targetRem.text || []);

    const hostRem = type === 'pdf'
      ? await getActivePdfForIncRem(rp, baseData.rem)
      : await findHTMLinRem(rp, baseData.rem);
    let readerTs = 0;
    if (hostRem) {
      const hist = await getPageHistory(rp, baseData.rem._id, hostRem._id);
      readerTs = hist[hist.length - 1]?.timestamp ?? 0;
    }
    return {
      targetRemId: entry.highlightId,
      text,
      isLatest: (entry.timestamp ?? 0) > readerTs,
    };
  }, [baseData?.rem?._id, remType]);


  // ✅ MEMOIZE CALCULATIONS (but they must run every render, not conditionally)
  // 10297b3 sync: upstream's plugin-wide colour map (one colour per priority). A hook — it
  // stays here, above the early returns.
  const colorScale = usePriorityColorScale();

  const percentiles = useMemo(() => {
    if (!coreData) return { kb: null, doc: null };

    const { incRemInfo, sessionCache } = coreData;
    const kbPercentile = calculateRelativePercentile(allIncRems, incRemInfo.remId);
    const docPercentile = sessionCache?.incRemDocPercentiles?.[incRemInfo.remId] ?? null;

    return { kb: kbPercentile, doc: docPercentile };
  }, [coreData, allIncRems]);

  // Calculate history stats for display (must be before early returns)
  const historyStats = useMemo(() => {
    if (!coreData?.incRemInfo?.history || coreData.incRemInfo.history.length === 0) {
      return { reps: 0, totalMinutes: 0 };
    }
    // Only count real repetitions (events that count for interval calculation).
    // Uses the shared scheduling predicate — excludes markers, slot edits, and
    // 'importedRep' (imported flashcard reviews never belong to a rem's schedule).
    const realReps = coreData.incRemInfo.history.filter(h => repCountsForScheduling(h.eventType));
    const reps = realReps.length;
    const totalSeconds = realReps.reduce((total, rep) => total + (rep.reviewTimeSeconds || 0), 0);
    const totalMinutes = Math.round(totalSeconds / 6) / 10; // Round to 1 decimal
    return { reps, totalMinutes };
  }, [coreData?.incRemInfo?.history]);

  // Detect whether the stats separator `|` has flex-wrapped to a new line.
  // CSS cannot observe line-breaks in a flex-wrap container, so we compare the
  // vertical position of the separator span against the stats div with a layout effect.
  // The `|` stays in the DOM (opacity: 0 when hidden) so it's always measurable.
  const statsSepRef = useRef<HTMLSpanElement>(null);
  const statsContainerRef = useRef<HTMLDivElement>(null);
  const [statsSepVisible, setStatsSepVisible] = useState(true);

  useLayoutEffect(() => {
    const sep = statsSepRef.current;
    const stats = statsContainerRef.current;
    if (!sep || !stats) return;
    // Compare vertical midpoints rather than top edges: in a centered flex row,
    // elements of different heights have different tops even when on the same row.
    const sepRect = sep.getBoundingClientRect();
    const statsRect = stats.getBoundingClientRect();
    const sepMid = sepRect.top + sepRect.height / 2;
    const statsMid = statsRect.top + statsRect.height / 2;
    const sameRow = Math.abs(sepMid - statsMid) < 4;
    setStatsSepVisible(sameRow);
  }); // No deps — runs after every render so it catches the first render where refs are populated

  // Review note (📝): parked per-rem in session storage on every keystroke and
  // attached to the history entry written by whichever action ends this review
  // (Next / Reschedule / Dismiss) — see stampNoteAndContext in lib/history_notes.
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteText, setNoteText] = useState('');
  // FORK (2026-10-11, review, reproduced live): the note box takes keyboard focus only when the
  // user opens it. Reopened on its own for a parked note, it took focus inside this frame the
  // moment the item appeared, and the next shortcut (Opt+T) went into the note instead of to
  // RemNote.
  const [noteFocusOnOpen, setNoteFocusOnOpen] = useState(false);
  const currentRemId = baseData?.rem?._id;
  useEffect(() => {
    // New card: reset the input, then prefill from a previously parked note
    // (e.g. typed earlier this session but not yet consumed).
    setNoteOpen(false);
    setNoteText('');
    if (!currentRemId) return;
    // FORK (2026-08-14, bug-hunt #47): stale-guard the async prefill. Advancing
    // quickly (A -> B) let A's promise resolve after B's effect had already run,
    // so B opened the note box prefilled with A's parked text. Storage is keyed
    // per rem so nothing was written to the wrong rem — but the wrong text was
    // shown, and would have been saved to B on the next review.
    let stale = false;
    getPendingReviewNote(plugin, currentRemId).then((parked) => {
      if (stale) return;
      if (parked) {
        setNoteText(parked);
        setNoteFocusOnOpen(false); // FORK (2026-10-11): shown, not focused
        setNoteOpen(true);
      }
    });
    return () => {
      stale = true;
    };
  }, [currentRemId]);

  // FORK (2026-08-14, bug-hunt #46): close the offset picker when the card
  // changes. RemNote gives every item of its queue a new frame, but 🔄 Another puts a second one
  // into the frame of the first (seen live, 2026-12-26) — so the row stayed open across a
  // transition, still labelled for the previous mode ("Skip to (no review)") on a
  // brand-new item. The chosen value/unit deliberately persist; only the open
  // state resets.
  useEffect(() => {
    setOffsetRowOpen(false);
    // FORK (2026-08-15, review §2.1): reset the ⚙️ Options panel too. Its toggle
    // BUTTON renders inside `{!isProcessed && ...}` but the panel itself did not,
    // and unlike the offset row it was never reset per card — so "open Options →
    // Next → Previous" landed on the already-processed row with the panel still
    // open, offering Reschedule / Change Priority / Review with Timer. The last of
    // those calls updateReviewRemData, which breaks Deviation 8's invariant that
    // nothing reachable on that row can write a schedule.
    setShowAdvancedOptions(false);
  }, [currentRemId]);

  // ✅ NOW we can do early returns AFTER all hooks are called
  if (!coreData) {
    return (
      <div style={{
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        padding: '20px',
        color: '#6b7280',
        fontSize: '13px'
      }}>
        Loading...
      </div>
    );
  }

  const { ctx, rem, incRemInfo, sessionCache } = coreData;

  // FORK (2026-08-14): an item whose next repetition is in the future has already
  // been processed — a stale queue entry (reviewed on another device mid-session)
  // or one revisited with Previous. It used to be silently skipped by a due-check
  // effect in queue.tsx; it is now shown with a distinct button row instead, so
  // "already done" is visible rather than inferred from an item vanishing.
  const isProcessed = Date.now() < incRemInfo.nextRepDate;

  // FORK (2026-11-14): the Rotation text as lib/rotation.ts reads it — the same reading the
  // review writer uses. `invalid` = something is written and it was not understood; Next and
  // Open then say so in amber and fall back to the scheduler.
  const rotationRule = parseRotation(incRemInfo.rotation, { weekend: rotationWeekend });
  const hasInvalidRotation = rotationRule.kind === 'invalid';
  const rotationWords = describeRotation(rotationRule, { weekend: rotationWeekend });
  // The hover texts of this row stay within 120 characters: its frame has room for two lines under
  // a button, and HoverTipLayer leaves a longer text to the system's tooltip, which RemNote's
  // desktop app often does not show (2026-12-25).
  const nextTitle = hasInvalidRotation
    ? `Next (normal schedule): ${ROTATION_HELP_SHORT}`
    : rotationWords.length > 46 // several dates in a year
    ? `Next (Opt+T) — Rotation: ${rotationWords.length > 95 ? `${rotationWords.slice(0, 94)}…` : rotationWords}`
    : 'Next (Cmd/Ctrl+Right or Opt+T): record the review and move on' +
      (rotationWords ? ` — Rotation: ${rotationWords}` : '');

  const warningStyle: React.CSSProperties = hasInvalidRotation
    ? {
        borderColor: 'var(--rn-clr-yellow, #f59e0b)',
        color: 'var(--rn-clr-yellow-dark, #92400e)',
      }
    : {};

  const capturePdfPageHistoryIfNeeded = async () => {
    // FORK (Deviation 13): PDF reader disabled — stop writing reading positions.
    if (!FORK_FEATURES.pdfReader) return;
    if (remType === 'pdf') {
      const pdfRem = await getActivePdfForIncRem(plugin, rem);
      if (pdfRem) {
        const currentPage = await getIncrementalReadingPosition(plugin, rem._id, pdfRem._id);

        if (currentPage) {
          // Carry a session bookmark forward so this reading-time entry does
          // not bury it and make the Scroll button appear stale.
          const carryHighlightId = await resolveSessionBookmarkCarry(plugin, rem._id, pdfRem._id, currentPage);
          // Compute review duration here (addPageToHistory no longer auto-
          // computes — bookmark/UI callers must not record durations).
          const startTime = await plugin.storage.getSession<number>(incremReviewStartTimeKey);
          const reviewTimeSeconds = startTime
            ? Math.round((Date.now() - startTime) / 1000)
            : undefined;
          await addPageToHistory(plugin, rem._id, pdfRem._id, currentPage, reviewTimeSeconds, carryHighlightId);
        }
      }
    }
  };

  const handleNextClick = async () => {
    await capturePdfPageHistoryIfNeeded();

    await handleNextRepetitionClick(plugin, incRemInfo);
  };

  const runManualNext = async (offsetDays: number) => {
    await handleNextRepetitionManualOffset(plugin, incRemInfo, offsetDays);
  };

  /** External http(s) tabs only when title ends with "(OpenLink)" — otherwise Open Editor opens the Rem document only. */
  const openExternalLinkTabsWhenOpenLinkTagged = () => {
    if (remTitleEndsWithOpenLinkTagState !== true) return;
    externalUrls?.forEach((url) => window.open(url, '_blank'));
  };

  const shouldSkipRemDocumentForOpenEditor =
    remTitleEndsWithOpenLinkTagState === true && (externalUrls?.length ?? 0) > 0;

  // FORK (2026-08-14): the processed state's Open Editor. Same navigation as the
  // normal one — (OpenLink) policy included — but it records NO review and leaves
  // the schedule untouched. Re-reviewing an item you deliberately went back to look
  // at would overwrite the very date that marks it as already processed.
  const openEditorWithoutReview = async () => {
    // Synchronous first, so the user-gesture token survives for window.open.
    openExternalLinkTabsWhenOpenLinkTagged();
    if (shouldSkipRemDocumentForOpenEditor) await plugin.queue.removeCurrentCardFromQueue();
    else await openFromQueue(plugin, rem);
  };

  /**
   * "(OpenLink)" + URLs: external tabs, no Rem doc, and the queue moves on. Otherwise the Rem's
   * document only. FORK (2026-12-23, owner request): it opens from the item itself, without
   * moving the queue on, so that no other card shows in between (lib/open_from_queue.ts).
   * The review is saved first: this widget goes with the queue. When it could not be saved
   * (handleNextRepetitionClick has said so) the item stays due, and the Rem opens all the same.
   */
  const performOpenEditorFlow = async () => {
    openExternalLinkTabsWhenOpenLinkTagged();
    if (shouldSkipRemDocumentForOpenEditor) {
      await handleNextClick();
      return;
    }
    await capturePdfPageHistoryIfNeeded();
    await handleNextRepetitionClick(plugin, incRemInfo, { advanceQueue: false });
    await openFromQueue(plugin, rem);
  };

  // FORK (2026-11-21, owner request): Open's ↗ part — what Ctrl+Shift+G does. Open opens the
  // Rem here and the queue is left behind; this opens it in a new browser tab, so the queue
  // stays in this one: the review is recorded and the queue moves on, as with Next. An
  // (OpenLink) item opens its link(s) instead, as Open does. The tab is opened first and
  // synchronously, while the click still counts as the user's (pop-up blockers), and it does
  // not wait for anything: in RemNote's desktop app window.open may hand the address to the
  // system browser and return null, so null is no proof that nothing opened.
  const openInNewTabNow = () => {
    if (shouldSkipRemDocumentForOpenEditor) openExternalLinkTabsWhenOpenLinkTagged();
    else window.open(remDocumentUrl(rem._id, remnoteEnvironment), '_blank');
  };
  const performOpenInNewTabFlow = async () => {
    openInNewTabNow();
    await handleNextClick();
  };
  // FORK (2026-11-21, owner request: "on an already reviewed item also add the chip to open it
  // in a new tab"): the already-reviewed row's Open has the ↗ part too, schedule-neutral like the
  // rest of that row (Deviation 8): the tab opens and the queue moves on, recording nothing — what
  // that row's Open does in RemNote, and what Ctrl+Shift+G does on it.
  const openInNewTabWithoutReview = async () => {
    openInNewTabNow();
    await plugin.queue.removeCurrentCardFromQueue();
  };

  // Open Editor with a manual offset: same flow as the main click, but the
  // review is recorded with the chosen offset instead of the scheduler's date.
  const runOpenEditorWithOffset = async (offsetDays: number) => {
    openExternalLinkTabsWhenOpenLinkTagged();
    if (shouldSkipRemDocumentForOpenEditor) {
      await runManualNext(offsetDays);
      return;
    }
    // FORK (2026-08-15, review §2.4): AWAIT the review before navigating — the navigation tears
    // this widget down, and a write it interrupts is lost. As performOpenEditorFlow does.
    await handleNextRepetitionManualOffset(plugin, incRemInfo, offsetDays, { advanceQueue: false });
    await openFromQueue(plugin, rem);
  };

  // FORK (2026-08-14, bug-hunt #52 + #59): `!== null`, not truthiness —
  // calculateRelativePercentile legitimately returns 0.0 for the top-priority rem
  // once the KB exceeds ~2000 items, and `0 ?` is falsy, so the most important
  // item in the KB rendered a grey border. And when there IS no percentile, fall
  // back to the absolute priority exactly as queue_info_bar does, instead of
  // diverging to neutral grey while its comment claimed the two matched.
  // FORK (#13, completed 2026-08-14): a 'fallback' prioritySource means the
  // priority slot could NOT be read and the number is the placeholder 50, which
  // types.ts says "means nothing". queue_priority_chip and queue_info_bar were
  // both taught this; THIS bar was missed — so a damaged rem showed a grey `P?`
  // chip reading "could not be read" in the toolbar and, two inches below, a
  // confidently coloured border plus a ringed band asserting the item sits at 50.
  const priorityUnreadable = incRemInfo.prioritySource === 'fallback';
  // 10297b3 sync: with a colour map the colour is the priority's place on it — the same
  // colour the Rem's badge has in the editor and the chip has in the toolbar; without one,
  // the rank and then the bare value, as before (colorForPriority's own fallback order,
  // which tests `??` and so keeps a 0.0 rank — the #52/#59 point above).
  const priorityColor = priorityUnreadable
    ? QUEUE_PRIORITY_NEUTRAL_COLOR
    : colorForPriority(colorScale, incRemInfo.priority, percentiles.kb);
  const buttonStyles = getButtonStyles();

  // When both a reader bookmark and an outline read point exist, the reader
  // bookmark is the "latest" only when the read point isn't (mirrors the editor
  // timer's marker). With no read point there's nothing to compare, so no badge.
  const readerBookmarkIsLatest = !!remReadPointInfo && !remReadPointInfo.isLatest;

  // --- NEW: Check if current IncRem is directly impacting the shield ---
  const isKbShieldActive = shieldStatusAsync?.kb && incRemInfo.priority === shieldStatusAsync.kb.absolute;
  const isDocShieldActive = shieldStatusAsync?.doc && incRemInfo.priority === shieldStatusAsync.doc.absolute;
  const isAnyShieldActive = isKbShieldActive || isDocShieldActive;

  // Container styles using RemNote CSS variables
  const containerStyle: React.CSSProperties = {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    padding: QUEUE_INFO_BAR_OUTER_PADDING,
    backgroundColor: 'var(--rn-clr-background-primary)',
    borderRadius: '12px',
  };

  const buttonRowStyle: React.CSSProperties = isPhone
    ? // FORK (2026-11-14): one line of icon buttons that share its width.
      { display: 'flex', gap: '4px', alignItems: 'stretch', flexWrap: 'nowrap' }
    : {
        display: 'flex',
        gap: '8px',
        alignItems: 'center',
        justifyContent: 'center',
        flexWrap: 'wrap',
      };

  /** FORK (2026-11-14; 2026-11-21): a button's face — its icon alone on a phone, its icon
   *  over its word on a computer. */
  const iconLabel: React.CSSProperties = { ...buttonStyles.label, fontSize: '12px' };
  const face = (words: string, icon: React.ReactNode) =>
    isPhone ? icon : (
      <>
        {icon}
        <div style={iconLabel}>{words}</div>
      </>
    );
  /** FORK (2026-11-14; 2026-11-21): an Options button's face — its icon alone on a phone,
   *  its icon beside its words on a computer. Line icons, as in the main row (they were
   *  emoji). */
  const optionFace = (icon: React.ReactNode, words: string) =>
    isPhone ? icon : (
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
        {icon}
        <span style={buttonStyles.label}>{words}</span>
      </div>
    );
  /** Next's second line: the time until the next repetition, or the Rotation that was not understood. */
  const nextWhen = hasInvalidRotation ? (
    <div style={{ ...buttonStyles.sublabel, color: 'var(--rn-clr-yellow, #f59e0b)' }}>
      {isPhone ? 'invalid' : 'invalid rotation'}
    </div>
  ) : (
    <div style={buttonStyles.sublabel}><NextRepTime rem={incRemInfo} bare /></div>
  );
  // Outline colouring (Dismiss-style): border + font only, neutral background.
  const openColour: React.CSSProperties = {
    color: 'var(--rn-clr-green, #16a34a)',
    border: '1px solid var(--rn-clr-green, #16a34a)',
  };
  const openTitle = shouldSkipRemDocumentForOpenEditor
    ? 'Open (Ctrl+G): record the review, open the link(s) in new tab(s) and move on — the title ends with "(OpenLink)"'
    : 'Open (Ctrl+G): record the review and open this Rem in the editor ("(OpenLink)" at a title\'s end opens its links)';
  const newTabTitle = shouldSkipRemDocumentForOpenEditor
    ? 'Open in a new tab (Ctrl+Shift+G): open the external link(s) in new tab(s), record the review and move on'
    : 'Open in a new tab (Ctrl+Shift+G): record the review, open this Rem in a new browser tab, and move on here';
  // FORK (2026-12-28): the same two on the already-reviewed row, where nothing is recorded.
  const reviewedOpenTitle = shouldSkipRemDocumentForOpenEditor
    ? 'Open: open the link(s) in new tab(s) and move on — no review, same schedule'
    : 'Open: open this Rem in the editor without re-reviewing it — its schedule stays as it is';
  const reviewedNewTabTitle = shouldSkipRemDocumentForOpenEditor
    ? 'Open in a new tab (Ctrl+Shift+G): open the link(s) in new tab(s) and move on — no review, same schedule'
    : 'Open in a new tab (Ctrl+Shift+G): open this Rem in a new browser tab and move on — no review, same schedule';

  const dividerStyle: React.CSSProperties = {
    width: '1px',
    height: '40px',
    backgroundColor: 'var(--rn-clr-border-primary)',
    margin: '0 6px',
  };

  const infoBarStyle = getQueueInfoBarStyle(priorityColor);

  return (
    <div
      style={containerStyle}
      className="incremental-everything-answer-buttons"
      onMouseDown={(e) => {
        // Prevent the plugin iframe from capturing keyboard focus on non-interactive areas.
        // Without this, clicking the answer buttons area steals focus from RemNote's
        // parent window, blocking native queue shortcuts like "P" (previewer) and "G" (Go to Rem).
        if (!(e.target as HTMLElement).closest('button, [role="button"], a, input, select, textarea')) {
          e.preventDefault();
        }
      }}
      onClick={(e) => {
        // After any click, return focus to the parent window so native
        // RemNote shortcuts work immediately. EXCEPT for text inputs (the
        // review-note field) — blurring those would make typing impossible.
        if ((e.target as HTMLElement).closest('input, textarea')) return;
        try {
          if (document.activeElement instanceof HTMLElement) {
            document.activeElement.blur();
          }
          window.parent?.focus();
        } catch (_) { /* cross-origin safe */ }
      }}
    >
      {/* FORK (2026-08-14): "already processed" row — shown instead of the normal
          actions when this item's next repetition is in the future. Reached by
          pressing Previous after reviewing, or by meeting a queue entry that another
          device has since rescheduled. The point is that the item stays VISIBLE and
          says so, rather than being silently advanced past. */}
      {isProcessed && (
        <div style={buttonRowStyle}>
          <Button
            variant="secondary"
            disabled={isBusy}
            onClick={() => runExclusive(async () => {
              await plugin.queue.goBackToPreviousCard();
            })}
            title="Previous: Go back to the previous card in the queue"
            style={isPhone ? PHONE_ICON_BUTTON : DESKTOP_BUTTON} // FORK (2026-11-14; 2026-11-21)
          >
            {face('Previous', <PreviousIcon size={ICON_SIZE} />)}
          </Button>

          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '0 14px',
              lineHeight: 1.25,
              whiteSpace: 'nowrap',
              // FORK (2026-11-14): on a phone the status takes what the three icons leave.
              ...(isPhone ? { flex: '1 1 0', minWidth: 0, padding: '0 4px', overflow: 'hidden' } : {}),
            }}
            title={`Already reviewed. Next repetition ${dayjs(incRemInfo.nextRepDate).format('dddd, D MMMM YYYY')}.`}
          >
            <span style={{ fontWeight: 700, fontSize: '13px', color: 'var(--rn-clr-green, #16a34a)' }}>
              ✓ Already reviewed
            </span>
            <span style={{ fontSize: '11px', color: 'var(--rn-clr-content-tertiary)' }}>
              {/* FORK (2026-12-23, R-046): calendar days, as the chip under a title counts them */}
              due {inDaysText(incRemInfo.nextRepDate)}
              {' · '}
              {dayjs(incRemInfo.nextRepDate).format('ddd, MMM D')}
            </span>
          </div>

          {isPhone ? (
            <Button
              variant="secondary"
              disabled={isBusy}
              style={{ ...openColour, ...PHONE_ICON_BUTTON }} // FORK (2026-11-14)
              onClick={() => runExclusive(openEditorWithoutReview)}
              title={reviewedOpenTitle}
            >
              {face('Open', <OpenIcon size={ICON_SIZE} />)}
            </Button>
          ) : (
            // FORK (2026-11-21, owner request): with the ↗ part, as on the normal row — here
            // schedule-neutral too (openInNewTabWithoutReview).
            <SplitButton
              variant="secondary"
              disabled={isBusy}
              style={{ ...openColour, ...DESKTOP_BUTTON }}
              onClick={() => runExclusive(openEditorWithoutReview)}
              title={reviewedOpenTitle}
              onChevronClick={() => runExclusive(openInNewTabWithoutReview)}
              chevronContent={<NewTabIcon size={15} />}
              chevronTitle={reviewedNewTabTitle}
              chevronDisabled={isBusy}
            >
              {face('Open', <OpenIcon size={ICON_SIZE} />)}
            </SplitButton>
          )}

          {/* Plain secondary styling, exactly like Previous: NOTHING in this row
              changes the item's schedule, and the buttons should look like it.
              This Next therefore only advances the queue — it deliberately does
              NOT call handleNextClick, which would record a repetition and
              rewrite nextRepDate from today. */}
          <Button
            variant="secondary"
            disabled={isBusy}
            onClick={() => runExclusive(async () => {
              await plugin.queue.removeCurrentCardFromQueue();
            })}
            title="Next: move on to the next item — this item's schedule is left as it is"
            style={isPhone ? PHONE_ICON_BUTTON : DESKTOP_BUTTON} // FORK (2026-11-14; 2026-11-21)
          >
            {face('Next', <NextIcon size={ICON_SIZE} />)}
          </Button>
        </div>
      )}

      {/* Single row of buttons */}
      {!isProcessed && (
      <div style={buttonRowStyle}>
        {/* FORK (2026-11-24): left of Another — see rowSide. */}
        <div style={rowSide('left')}>
        <Button
          variant="secondary"
          disabled={isBusy}
          onClick={() => runExclusive(async () => {
            // No back-nav flag needed since 2026-08-14: nothing auto-skips an
            // item that is no longer due — it renders the 'already processed'
            // state instead (see isProcessed below).
            await plugin.queue.goBackToPreviousCard();
          })}
          title="Previous: Go back to the previous card in the queue"
          style={isPhone ? phoneShare() : DESKTOP_BUTTON}
        >
          {face('Previous', <PreviousIcon size={ICON_SIZE} />)}
        </Button>

        {/* FORK (2026-11-21, owner request): no ▼ any more — the Reschedule button below
            opens the date picker for Next, Open and Skip alike. */}
        <Button
          variant="secondary"
          disabled={isBusy}
          onClick={() => runExclusive(handleNextClick)}
          title={nextTitle}
          style={{
            // Outline colouring (Dismiss-style): border + font only, neutral background.
            color: 'var(--rn-clr-blue, #3b82f6)',
            border: '1px solid var(--rn-clr-blue, #3b82f6)',
            ...warningStyle,
            // FORK (2026-11-14): on a phone Next is the widest button of the line — it alone
            // keeps its second line, the time until the next repetition.
            ...(isPhone ? phoneShare(1.5) : { ...DESKTOP_BUTTON, padding: '4px 12px' }),
          }}
        >
          {isPhone ? (
            <>
              <NextIcon size={ICON_SIZE} />
              {nextWhen}
            </>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <NextIcon size={ICON_SIZE} />
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
                <div style={buttonStyles.label}>Next</div>
                {nextWhen}
              </div>
            </div>
          )}
        </Button>

        {/* Open. FORK (2026-11-21, owner request): no second line ("it being shown on Next
            only is fine"), and on a computer its side part opens the Rem in a new browser
            tab (performOpenInNewTabFlow, Ctrl+Shift+G) instead of the date picker. A phone
            has no side part: RemNote's app has no tabs to open. runExclusive reaches
            `await fn()` without yielding, so each flow's synchronous first statement (the
            window.open) still runs in the click's own tick — the user-gesture token survives
            the wrapper. */}
        {isPhone ? (
          <Button
            variant="secondary"
            disabled={isBusy}
            onClick={() => runExclusive(performOpenEditorFlow)}
            title={openTitle}
            style={{ ...openColour, ...warningStyle, ...phoneShare() }}
          >
            <OpenIcon size={ICON_SIZE} />
          </Button>
        ) : (
          <SplitButton
            variant="secondary"
            disabled={isBusy}
            onClick={() => runExclusive(performOpenEditorFlow)}
            title={openTitle}
            style={{ ...openColour, ...warningStyle, ...DESKTOP_BUTTON }}
            onChevronClick={() => runExclusive(performOpenInNewTabFlow)}
            chevronContent={<NewTabIcon size={15} />}
            chevronTitle={newTabTitle}
            chevronDisabled={isBusy}
          >
            {face('Open', <OpenIcon size={ICON_SIZE} />)}
          </SplitButton>
        )}
        </div>

        {/* FORK (Deviation 16, 2026-10-10): another item — a different due Incremental Rem in
            this same queue slot, right away: no review, no reschedule, no detour through the
            flashcards. This one goes back into the shuffle (2026-12-23, lib/queue_swap.ts).
            FORK (2026-11-24): in the middle of the row (rowSide); on a phone a fixed width
            between two sides of equal width. */}
        <Button
          variant="secondary"
          disabled={isBusy}
          title="Another item (Opt+R): show a different due one instead; this one goes back in — no review, no reschedule"
          onClick={() => runExclusive(async () => {
            const result = await requestAnotherIncRem(plugin, rem._id);
            if (result.outcome === 'none') await plugin.app.toast(NO_OTHER_ITEM_MESSAGE);
            else if (result.outcome === 'timeout') await plugin.app.toast(ANOTHER_TIMEOUT_MESSAGE);
            else if (result.outcome === 'swapped') {
              // Keep the row locked until THIS row acts on the new rem, so no action
              // can land on the one just set aside (bounded; never fails the swap).
              const until = Date.now() + 1500;
              while (Date.now() < until && shownRemIdRef.current !== result.showRemId) {
                await new Promise((r) => setTimeout(r, 50));
              }
            }
          })}
          style={isPhone ? { ...phoneShare(), flex: '0 0 44px' } : DESKTOP_BUTTON}
        >
          {/* FORK (2026-11-21): a line icon and a word, like the rest of the row (it was the 🔄 emoji alone). */}
          {face('Another', <AnotherIcon size={ICON_SIZE} />)}
        </Button>

        {/* FORK (2026-11-24): right of Another — icons alone on a computer too (rowSide). */}
        <div style={rowSide('right')}>
        {/* FORK (2026-11-21, owner request: "make rescheduling its own button"): opens the
            date picker below — the three ▼ of Next, Open and Skip in one button.
            FORK (2026-11-24): right of Another (it was left of it). */}
        <Button
          variant={offsetRowOpen ? 'primary' : 'secondary'}
          onClick={() => setOffsetRowOpen((open) => !open)}
          title="Reschedule: pick a date for Next, Open or Skip"
          style={isPhone ? phoneShare() : DESKTOP_ICON_BUTTON}
        >
          <RescheduleIcon size={SIDE_ICON_SIZE} />
        </Button>

        <Button
          variant="danger"
          disabled={isBusy}
          onClick={() => runExclusive(async () => {
            // FORK (Deviation 13): card surface disabled — don't stamp CardPriority
            // tags onto dismissed rems (T4).
            if (FORK_FEATURES.cardSurface) await handleCardPriorityInheritance(plugin, rem, incRemInfo);

            //Calculate review time and add current history entry
            const startTime = await plugin.storage.getSession<number>(incremReviewStartTimeKey);
            const reviewTimeSeconds = startTime ? dayjs().diff(dayjs(startTime), 'second') : 0;

            const currentRep: IncrementalRep = {
              date: Date.now(),
              scheduled: incRemInfo.nextRepDate,
              reviewTimeSeconds: reviewTimeSeconds,
              eventType: 'rep',
              // FORK (#13): omits priority entirely when it is the unreadable
              // placeholder, instead of laundering 50 into history.
              ...priorityStampFor(incRemInfo),
            };

            const updatedHistory = [...(incRemInfo.history || []), currentRep];

            // Save updated history to dismissed powerup BEFORE removing incremental
            await transferToDismissed(plugin, rem, updatedHistory);

            // FORK (2026-12-28): from here on the history is kept, and a list that cannot be written is no reason to say
            // "not saved": pressed again as told, the sitting stood in the history twice.
            const listNotWritten = (error: unknown) => console.warn('[Dismiss] a list could not be written', rem._id, error);
            // Reflect the dismissal in the Incremental History widget
            await addToIncrementalHistory(plugin, rem._id, { dismissed: true }).catch(listNotWritten);

            // Remove from session cache
            await removeIncrementalRemCache(plugin, rem._id).catch(listNotWritten);

            // Like "Next", leaving the rem should restore the queue dashboard.
            // Set the flag BEFORE the destructive call below (the persistent
            // QueueLoadCard listener consumes it once the next card loads).
            await requestQueueDashboardRefocus(plugin, 'dismiss-button');

            // CRITICAL: Both removePowerup and removeCurrentCardFromQueue must be
            // fired simultaneously. removePowerup destroys the widget sandbox
            // shortly after resolving, so any subsequent await never completes.
            // By initiating both calls at once, both IPC messages reach RemNote
            // before either can trigger sandbox destruction.
            console.log('[Dismiss] Firing removePowerup + removeCurrentCardFromQueue simultaneously for rem:', rem._id);
            // FORK (2026-12-28, reproduced live): `allSettled` swallowed a refusal. The queue moved on as if the item had
            // been dismissed, and it was left with both tags, still due and missing from the plugin's list. This frame goes
            // with the item, before it could do or say anything about that: the hidden frame looks after it (tracker.ts).
            const name = (rem.text ?? []).map((part: any) => (typeof part === 'string' ? part : part?.text ?? '')).join('').trim().slice(0, 60);
            await plugin.storage.setSession(queueDismissalKey, { remId: rem._id, name, at: Date.now() } as QueueDismissal).catch(listNotWritten);
            await Promise.allSettled([rem.removePowerup(powerupCode), plugin.queue.removeCurrentCardFromQueue(true)]);
            console.log('[Dismiss] Both operations settled');
          })}
          title="Dismiss (Opt+X twice): finish this item for good"
          style={isPhone ? phoneShare() : DESKTOP_ICON_BUTTON}
        >
          <DismissIcon size={SIDE_ICON_SIZE} />
        </Button>

        <Button
          onClick={() => setShowAdvancedOptions(!showAdvancedOptions)}
          variant={showAdvancedOptions ? "primary" : "secondary"}
          title="Options: priority, review note, help"
          style={isPhone ? phoneShare() : DESKTOP_ICON_BUTTON} // FORK (2026-11-14; 2026-11-21; 2026-11-24)
        >
          <OptionsIcon size={SIDE_ICON_SIZE} />
        </Button>

        {/* FORK (2026-10-11, owner request): Skip goes last — Previous first, Skip last.
            FORK (2026-11-21): no ▼ — Skip to a date is in the Reschedule picker. */}
        <Button
          variant="secondary"
          disabled={isBusy}
          onClick={() => runExclusive(async () => {
            await plugin.queue.removeCurrentCardFromQueue();
          })}
          title="Skip (Opt+B): next item, no review"
          style={{
            // Outline colouring (Dismiss-style): border + font only, neutral background.
            color: 'var(--rn-clr-purple, #8b5cf6)',
            border: '1px solid var(--rn-clr-purple, #8b5cf6)',
            ...(isPhone ? phoneShare() : DESKTOP_ICON_BUTTON),
          }}
        >
          <SkipIcon size={SIDE_ICON_SIZE} />
        </Button>
        </div>
      </div>
      )}

      {/* Offset picker — opened by the Reschedule button (FORK, 2026-11-21; until then by the
          ▼ of Next, Open and Skip, each for its own action). Number stepper + unit toggle +
          live landing date, and under them one button per action the date can go with.
          Same visual convention as the Options row below. */}
      {/* FORK (2026-10-11, reproduced live): `!isProcessed` — as for the Options panel
          below. An item whose due date moves into the future while the picker is open (a
          review on another device, a date changed by hand) switches to the already-reviewed
          row, and the picker's buttons would still have recorded a review there. */}
      {!isProcessed && offsetRowOpen && (() => {
        const offsetDays = offsetToDays(offsetValue, offsetUnit);
        const landing = dayjs().startOf('day').add(offsetDays, 'day');
        // FORK (2026-12-28): what will be saved, also while the field is empty or holds a minus: it said "Next in 0 days"
        // and saved tomorrow.
        const shownValue = Math.max(1, offsetValue || 1);
        const unitWord = shownValue === 1 ? offsetUnit.slice(0, -1) : offsetUnit;
        const amount = `${shownValue} ${unitWord}`;
        type OffsetAction = 'next' | 'editor' | 'skip';
        const runWith = (action: OffsetAction) => runExclusive(async () => {
          setOffsetRowOpen(false);
          if (action === 'next') {
            await runManualNext(offsetDays);
          } else if (action === 'editor') {
            await runOpenEditorWithOffset(offsetDays);
          } else {
            await rescheduleWithoutReview(plugin, incRemInfo, offsetDays);
          }
        });
        // The three actions the ▼ of Next, Open and Skip used to pick, with the main row's
        // icons and colours (border + font only). On a phone each says its action alone.
        const offsetActions: {
          action: OffsetAction;
          icon: React.ReactNode;
          words: string;
          short: string;
          colour: string;
          title: string;
        }[] = [
          {
            action: 'next',
            icon: <NextIcon size={16} />,
            words: `Next in ${amount}`,
            short: 'Next',
            colour: 'var(--rn-clr-blue, #3b82f6)',
            title: `Record a review and schedule the next repetition in ${offsetDays} day(s) — also Enter in the number field`,
          },
          {
            action: 'editor',
            icon: <OpenIcon size={16} />,
            words: `Open, next in ${amount}`,
            short: 'Open',
            colour: 'var(--rn-clr-green, #16a34a)',
            title: `Record a review scheduled in ${offsetDays} day(s), then open this Rem in the editor`,
          },
          {
            action: 'skip',
            icon: <SkipIcon size={16} />,
            words: `Skip to ${amount}`,
            short: 'Skip',
            colour: 'var(--rn-clr-purple, #8b5cf6)',
            title: `Move the next repetition to ${offsetDays} day(s) from now, without recording a review`,
          },
        ];
        const stepBtnStyle: React.CSSProperties = {
          width: 28,
          height: 28,
          borderRadius: 8,
          border: '1px solid var(--rn-clr-border-primary)',
          backgroundColor: 'var(--rn-clr-background-primary)',
          color: 'var(--rn-clr-content-primary)',
          fontSize: 15,
          fontWeight: 600,
          lineHeight: 1,
          cursor: 'pointer',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        };
        return (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
              backgroundColor: 'var(--rn-clr-background-secondary)',
              padding: '8px 12px',
              borderRadius: '8px',
              border: '1px solid var(--rn-clr-border-primary)',
            }}
          >
            <div
              style={{
                display: 'flex',
                gap: '10px',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {/* Stepper: − [n] + */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                <button
                  style={stepBtnStyle}
                  title="Decrease"
                  onClick={() => setOffsetValue((v) => Math.max(1, v - 1))}
                >
                  −
                </button>
                <input
                  type="number"
                  min={1}
                  max={999}
                  value={offsetValue}
                  title="Enter: Next with this date. Escape: close."
                  onChange={(e) => {
                    // FORK (2026-08-14, bug-hunt #37): allow the field to be empty
                    // while editing. This is a CONTROLLED input, so ignoring NaN
                    // meant the old value was re-rendered immediately: deleting both
                    // digits of "12" was impossible, and changing it required
                    // select-all-then-type. 0 is a valid transient state; the value
                    // is clamped on blur and on apply.
                    const t = e.target.value;
                    if (t === '') {
                      setOffsetValue(0);
                      return;
                    }
                    const n = parseInt(t, 10);
                    if (!isNaN(n)) setOffsetValue(Math.min(999, n));
                  }}
                  onBlur={() => setOffsetValue((v) => Math.min(999, Math.max(1, v || 1)))}
                  onKeyDown={(e) => {
                    // FORK (2026-11-21): Enter is Next — the first of the three, as it was the
                    // action of the ▼ opened most.
                    if (e.key === 'Enter') runWith('next');
                    if (e.key === 'Escape') setOffsetRowOpen(false);
                    // FORK (2026-10-11, review): the row closes and this field with it; hand the
                    // keyboard back to RemNote, or the next shortcut is lost in this frame.
                    if (e.key === 'Enter' || e.key === 'Escape') handFocusBackToRemNote();
                    e.stopPropagation();
                  }}
                  style={{
                    width: 52,
                    height: 28,
                    textAlign: 'center',
                    fontSize: isPhone ? 16 : 13, // FORK (2026-12-28): under 16 px an iPhone zooms the page in
                    fontWeight: 600,
                    borderRadius: 8,
                    border: '1px solid var(--rn-clr-border-primary)',
                    backgroundColor: 'var(--rn-clr-background-primary)',
                    color: 'var(--rn-clr-content-primary)',
                    outline: 'none',
                  }}
                />
                <button
                  style={stepBtnStyle}
                  title="Increase"
                  onClick={() => setOffsetValue((v) => Math.min(999, v + 1))}
                >
                  +
                </button>
              </div>

              {/* Unit segmented toggle */}
              <div
                style={{
                  display: 'inline-flex',
                  borderRadius: 8,
                  border: '1px solid var(--rn-clr-border-primary)',
                  overflow: 'hidden',
                }}
              >
                {OFFSET_UNITS.map(({ unit, label }) => (
                  <button
                    key={unit}
                    onClick={() => setOffsetUnit(unit)}
                    style={{
                      padding: '5px 12px',
                      fontSize: 12,
                      fontWeight: 600,
                      border: 'none',
                      cursor: 'pointer',
                      backgroundColor:
                        offsetUnit === unit
                          ? 'var(--rn-clr-button-primary-bg, #3b82f6)'
                          : 'var(--rn-clr-background-primary)',
                      color: offsetUnit === unit ? '#ffffff' : 'var(--rn-clr-content-primary)',
                      transition: 'background-color 0.15s',
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* Landing date preview */}
              <span style={{ fontSize: '12px', color: 'var(--rn-clr-content-tertiary)', whiteSpace: 'nowrap' }}>
                → {landing.format(landing.isSame(dayjs(), 'year') ? 'ddd, MMM D' : 'ddd, MMM D, YYYY')}{offsetDays !== shownValue || offsetUnit !== 'days' ? ` (${offsetDays}d)` : ''}
              </span>
            </div>

            <div
              style={{
                display: 'flex',
                gap: '8px',
                flexWrap: isPhone ? 'nowrap' : 'wrap',
                justifyContent: 'center',
              }}
            >
              {offsetActions.map(({ action, icon, words, short, colour, title }) => (
                <Button
                  key={action}
                  variant="secondary"
                  disabled={isBusy}
                  onClick={() => runWith(action)}
                  title={title}
                  style={{
                    color: colour,
                    border: `1px solid ${colour}`,
                    minWidth: 0,
                    height: 34,
                    ...(isPhone ? { flex: '1 1 0', padding: 0 } : { padding: '0 12px' }),
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
                    {icon}
                    <span style={buttonStyles.label}>{isPhone ? short : words}</span>
                  </div>
                </Button>
              ))}
            </div>
          </div>
        );
      })()}

      {/* Advanced Options Toolbar. `!isProcessed` guards the PANEL as well as its
          toggle button (review §2.1) — see the per-card reset above. */}
      {!isProcessed && showAdvancedOptions && (
        <div style={{ 
          display: 'flex', 
          gap: '8px', 
          flexWrap: 'wrap', 
          alignItems: 'center', 
          justifyContent: 'center',
          backgroundColor: 'var(--rn-clr-background-secondary)',
          padding: '8px',
          borderRadius: '8px',
          border: '1px solid var(--rn-clr-border-primary)'
        }}>
          {/* FORK (2026-11-14): on a phone every button of this panel shows its icon alone
              (optionFace), at PHONE_ICON_BUTTON's size; its words go to the title.
              FORK (2026-11-21): no Reschedule here any more — the main row has its own
              Reschedule button (the date picker); Ctrl+J still opens upstream's reschedule
              popup. And line icons, as in the main row (they were emoji). */}

          <Button
            onClick={async () => { await plugin.widget.openPopup('priority', { remId: rem._id }); }}
            style={isPhone ? PHONE_ICON_BUTTON : undefined}
            title={isPhone ? 'Change Priority' : undefined}
          >
            {optionFace(<PriorityIcon size={OPTION_ICON_SIZE} />, 'Change Priority')}
          </Button>

          {/* FORK (2026-08-15, review §2.2): inside the row lock. This writes through
              the same updateReviewRemData funnel as Next, and handleNextRepetitionClick's
              deliberate `await sleep(150)` is a wide window in which the whole main row
              is disabled and this button was not — two overlapping runs both read
              pre-write history and append, losing a repetition or recording two for one
              review. The fork's own notes already described the lock as covering "every action
              button". */}
          {/* FORK (2026-10-10): Review with Timer is an option (FORK_FEATURES.editorReviewTimer). */}
          {FORK_FEATURES.editorReviewTimer && (
            <Button
              disabled={isBusy}
              onClick={() =>
                runExclusive(async () => {
                  await handleReviewInEditorRem(plugin, rem, remType);
                })
              }
              style={isPhone ? PHONE_ICON_BUTTON : undefined}
              title={isPhone ? 'Review with Timer' : undefined}
            >
              {optionFace(<ReviewInEditorIcon size={OPTION_ICON_SIZE} />, 'Review with Timer')}
            </Button>
          )}

          <Button
            onClick={() => {
              setNoteFocusOnOpen(true); // FORK (2026-10-11): opened by the user — focus it
              setNoteOpen((o) => !o);
            }}
            style={{
              color: noteOpen || noteText ? 'var(--rn-clr-green, #16a34a)' : undefined,
              ...(isPhone ? PHONE_ICON_BUTTON : {}),
              // A phone shows no words to turn green, so the open or filled note marks its border.
              ...(isPhone && (noteOpen || noteText) ? { border: '1px solid var(--rn-clr-green, #16a34a)' } : {}),
            }}
            title="Review note: an observation for this repetition's history entry (saved with Next, Open or Dismiss, not with Skip)"
          >
            {optionFace(<NoteIcon size={OPTION_ICON_SIZE} />, 'Review Note')}
          </Button>

          {FORK_FEATURES.pdfReader && activeHighlightId && (
            <Button onClick={async () => {
              const highlightRem = await plugin.rem.findOne(activeHighlightId);
              await highlightRem?.scrollToReaderHighlight();
            }}
              style={{ color: 'var(--rn-clr-yellow, #d97706)', ...(isPhone ? PHONE_ICON_BUTTON : {}) }}
              title={isPhone ? 'Scroll to Highlight' : undefined}
            >
              {optionFace(<LocateIcon size={OPTION_ICON_SIZE} />, 'Scroll to Highlight')}
            </Button>
          )}

          {FORK_FEATURES.pdfReader && bookmarkHighlightId && (
            <Button
              onClick={async () => {
                const bookmarkRem = await plugin.rem.findOne(bookmarkHighlightId);
                await bookmarkRem?.scrollToReaderHighlight();
              }}
              style={{
                backgroundColor: 'var(--rn-clr-background-secondary)',
                color: 'var(--rn-clr-blue, #3b82f6)',
                border: '2px solid var(--rn-clr-blue, #3b82f6)',
                fontWeight: 600,
                ...(isPhone ? PHONE_ICON_BUTTON : {}),
              }}
              title="Scroll to Bookmark: Jump to your last saved reading position in the document"
            >
              {optionFace(<BookmarkIcon size={OPTION_ICON_SIZE} />, `Scroll to Bookmark${readerBookmarkIsLatest ? ' • latest' : ''}`)}
            </Button>
          )}

          {FORK_FEATURES.readPoints && remReadPointInfo && (
            <Button
              onClick={async () => {
                const ok = window.confirm(
                  `Open the read point in the Editor?\n\n"${remReadPointInfo.text}"\n\n` +
                  `This records a review for the current Incremental Rem (like "Review in Editor"), ` +
                  `starts its timer, and opens the read point rem in the editor so you can resume reading there.`
                );
                if (!ok) return;
                await handleReviewInEditorRem(plugin, rem, remType, {
                  navigateToRemId: remReadPointInfo.targetRemId,
                });
              }}
              style={{ color: 'var(--rn-clr-green, #16a34a)', ...(isPhone ? PHONE_ICON_BUTTON : {}) }}
              title={`Read point set on a descendant rem: "${remReadPointInfo.text}". Click to open it in the Editor — this reviews the current IncRem (starts its timer) and jumps to the read point.`}
            >
              {optionFace(<BookmarkIcon size={OPTION_ICON_SIZE} />, `Read point${remReadPointInfo.isLatest ? ' • latest' : ''}`)}
            </Button>
          )}

          {(remType === 'html' || remType === 'html-highlight') && htmlSourceUrl && (
            <Button onClick={async () => {
              try {
                const newWindow = window.open(htmlSourceUrl, '_blank');
                if (!newWindow || newWindow.closed) {
                  const link = document.createElement('a');
                  link.href = htmlSourceUrl;
                  link.target = '_blank';
                  link.rel = 'noopener noreferrer';
                  document.body.appendChild(link);
                  link.click();
                  setTimeout(() => document.body.removeChild(link), 100);
                }
                await plugin.app.toast('📎 URL opened! Use RemNote Clipper in the browser to take notes.');
              } catch (error) {
                console.error('Error opening URL:', error);
                await plugin.app.toast('Error opening URL');
              }
            }}
              style={{ color: 'var(--rn-clr-blue, #2563eb)', ...(isPhone ? PHONE_ICON_BUTTON : {}) }}
              title={isPhone ? 'Open Web Clipper URL' : undefined}
            >
              {optionFace(<LinkIcon size={OPTION_ICON_SIZE} />, 'Open Web Clipper URL')}
            </Button>
          )}

          <Button
            onClick={() => window.open(`${IE_DOCS_BASE_URL}Reviewing-Items-in-the-Queue/`, '_blank')} // FORK (2026-12-28): upstream's new site
            style={isPhone ? PHONE_ICON_BUTTON : undefined}
            title={isPhone ? 'Help' : undefined}
          >
            {optionFace(<HelpIcon size={OPTION_ICON_SIZE} />, 'Help')}
          </Button>
        </div>
      )}

      {/* Review-note input — parked in session storage on every keystroke and
          attached to this repetition's history entry by Next/Reschedule/Dismiss. */}
      {noteOpen && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span style={{ fontSize: '13px' }}>📝</span>
          <input
            type="text"
            autoFocus={noteFocusOnOpen}
            value={noteText}
            maxLength={MAX_NOTE_LENGTH}
            placeholder="Observation for this repetition (saved with Next, Open or Dismiss)…"
            onChange={(e) => {
              setNoteText(e.target.value);
              setPendingReviewNote(plugin, rem._id, e.target.value).catch(console.error);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setNoteOpen(false);
                handFocusBackToRemNote(); // FORK (2026-10-11, review): as the offset field's Escape
              }
              // Keep queue shortcuts from firing while typing.
              e.stopPropagation();
            }}
            style={{
              flex: 1,
              minWidth: 0,
              fontSize: isPhone ? '16px' : '12px', // FORK (2026-12-28): under 16 px an iPhone zooms the page in
              padding: '6px 10px',
              borderRadius: '8px',
              border: '1px solid var(--rn-clr-border-primary)',
              backgroundColor: 'var(--rn-clr-background-secondary)',
              color: 'var(--rn-clr-content-primary)',
              outline: 'none',
            }}
          />
        </div>
      )}

      {/* Priority and Shield Info Bar */}
      {showInfoBar && (incRemInfo || (shouldDisplayShield && shieldStatusAsync)) && (
        <div style={infoBarStyle}>
          {/* FORK (Deviation 14): due-IncRem priority distribution, moved here
              from the queue's top counter. */}
          {/* No ringed band when the priority is unreadable — ringing band 5
              would assert a position on the scale that nothing supports. */}
          {showDistribution && (
            <QueueDistribution
              highlightPriority={priorityUnreadable ? null : incRemInfo.priority}
            />
          )}
          {/* FORK (Deviation 14): the priority pill, its KB/Doc percentiles and
              the ⟳ stale-doc-percentile hint used to sit here. They moved to the
              queue toolbar's P-chip (widgets/queue_priority_chip.tsx), which
              shows "P50 (92.5%)" and explains the source and the percentile on
              hover — one place for priority instead of two. The bar keeps its
              priority-coloured left border. */}
          {/* FORK (2026-08-14, bug-hunt #51): this flex wrapper is display:contents
              now. It used to hold the priority block AND the shield; with the
              priority moved to the toolbar chip it holds only the shield, which
              cannot render in this fork (FORK_FEATURES.shields is false, so
              shieldStatusAsync is hard-null). As a zero-width flex CHILD of a
              gap:16px row it still contributed two gaps where one belonged — a
              visible ~32px hole between the distribution bar and the separator.
              display:contents keeps the subtree for when shields are re-enabled
              while contributing no box of its own. */}
          <div style={{ display: 'contents' }}>
            {/* Shield Display */}
            {/* 🔌 Conditionally show Shield */}
            {!useLightMode && shouldDisplayShield && shieldStatusAsync && (
              <>
                <span style={{ color: 'var(--rn-clr-content-tertiary)' }}>|</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <span style={{
                      display: 'inline-block',
                      animation: isAnyShieldActive ? 'shieldPulse 2s ease-in-out infinite' : 'none'
                    }}>🛡️</span>
                    <span>IncRem Shield:</span>
                  </span>
                  <div style={{ display: 'flex', gap: '12px' }}>
                    {shieldStatusAsync.kb ? (
                      <span style={{
                        animation: isKbShieldActive ? 'shieldTextGlow 2s ease-in-out infinite' : 'none',
                        color: isKbShieldActive ? 'var(--rn-clr-blue)' : 'inherit'
                      }}>
                        KB: <strong style={{ color: percentileToHslColor(shieldStatusAsync.kb.percentile ?? shieldStatusAsync.kb.absolute) }}>{shieldStatusAsync.kb.absolute}</strong> ({shieldStatusAsync.kb.percentile?.toFixed(1)}%)
                      </span>
                    ) : (
                      <span>KB: 100%</span>
                    )}
                    {shieldStatusAsync.doc ? (
                      <span style={{
                        animation: isDocShieldActive ? 'shieldTextGlow 2s ease-in-out infinite' : 'none',
                        color: isDocShieldActive ? 'var(--rn-clr-blue)' : 'inherit'
                      }}>
                        Doc: <strong style={{ color: percentileToHslColor(shieldStatusAsync.doc.percentile ?? shieldStatusAsync.doc.absolute) }}>{shieldStatusAsync.doc.absolute}</strong> ({shieldStatusAsync.doc.percentile?.toFixed(1)}%)
                      </span>
                    ) : (
                      sessionCache?.dueIncRemsInScope && <span>Doc: 100%</span>
                    )}
                  </div>
                </div>
                <style>{`
                  @keyframes shieldPulse {
                    0%, 100% { transform: scale(1); filter: drop-shadow(0 0 0px rgba(59, 130, 246, 0)); }
                    50% { transform: scale(1.15); filter: drop-shadow(0 0 4px rgba(59, 130, 246, 0.6)); }
                  }
                  @keyframes shieldTextGlow {
                    0%, 100% { filter: brightness(1); }
                    50% { filter: brightness(1.3); text-shadow: 0 0 4px rgba(59, 130, 246, 0.3); }
                  }
                `}</style>
              </>
            )}
          </div>

          {/* Separator before Weighted/Reps — hidden when it has wrapped to a new line, and
              left out with the distribution (nothing before it to separate). */}
          {showDistribution && (
            <span
              ref={statsSepRef}
              style={{
                color: 'var(--rn-clr-content-tertiary)',
                opacity: statsSepVisible ? 1 : 0,
                pointerEvents: 'none',
              }}
            >|</span>
          )}

          {/* Right side: Weighted Shield + Reps — wraps together as a unit */}
          <div ref={statsContainerRef} style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
            {/* Weighted Shield Display */}
            {!useLightMode && shouldDisplayWeightedShield && shieldStatusAsync &&
              shieldStatusAsync.weightedKB !== null && shieldStatusAsync.weightedKB !== undefined && (
                <>
                  <WeightedShieldTooltip
                    kbValue={shieldStatusAsync.weightedKB}
                    docValue={shieldStatusAsync.weightedDoc}
                    allItems={allIncRems}
                    isDuePredicate={(r: any) => Date.now() >= r.nextRepDate && (!(shieldStatusAsync.seenRemIds || []).includes(r.remId) || r.remId === coreData?.rem?._id)}
                    docItems={shieldStatusAsync.docIncRems}
                    itemLabel="IncRem"
                  />
                  <span style={{ color: 'var(--rn-clr-content-tertiary)' }}>|</span>
                </>
              )
            }

            {/* Repetition History Stats and Icon */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span>
                <strong>{historyStats.reps}</strong> {historyStats.reps === 1 ? 'Rep' : 'Reps'}, <strong>{historyStats.totalMinutes}</strong> min
              </span>
              <span
                role="button"
                style={{
                  cursor: 'pointer',
                  fontSize: '16px',
                  opacity: 0.7,
                  padding: '4px',
                  borderRadius: '6px',
                  transition: 'opacity 0.2s, background-color 0.2s',
                }}
                onClick={() => plugin.widget.openPopup('repetition_history', { remId: rem._id })}
                onMouseEnter={(e) => {
                  e.currentTarget.style.opacity = '1';
                  e.currentTarget.style.backgroundColor = 'var(--rn-clr-background-tertiary)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.opacity = '0.7';
                  e.currentTarget.style.backgroundColor = 'transparent';
                }}
                title="Repetition History"
              >
                📊
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// 10297b3 sync: upstream draws hover hints itself (HoverTipLayer) — the desktop app stopped
// showing `title` tooltips in plugin frames in RemNote 1.29.x.
renderWidget(withHoverTips(AnswerButtons));
