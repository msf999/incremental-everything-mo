// components/DismissedItem.tsx
// FORK-ONLY (2026-12-31, owner request). What the queue shows of an item that was dismissed, when one goes back to it with
// Previous or Cmd+Z (in the queue that is RemNote's "back to the previous card"; it undoes nothing). It was an empty card over
// RemNote's own "Show Answer".
//
// RemNote draws a queue widget by the tag of its own Rem of the slot. So for the Dismissed tag there are two of them,
// widgets/dismissed_card.tsx and widgets/dismissed_buttons.tsx. Where Another has put the dismissed item in a slot, that Rem
// still has the Incremental tag, and the queue's two widgets draw the same (widgets/queue.tsx, widgets/answer_buttons.tsx).
//
// "Bring it back" is a job for the hidden frame (lib/incremental_rem/bring_back.ts). With its tag on again the item is drawn by
// the queue's widgets at once, as if nothing had happened.
import { usePlugin, useTrackerPlugin } from '@remnote/plugin-sdk';
import dayjs from 'dayjs';
import React, { useEffect, useState } from 'react';
import { dismissedItemShownKey, dismissedPowerupCode, failedReviewJobsKey, powerupCode } from '../lib/consts';
import { getDismissedHistoryFromRem } from '../lib/dismissed';
import { setCurrentIncrementalRem } from '../lib/incremental_rem';
import { withoutLastDismissal } from '../lib/incremental_rem/bring_back';
import { enqueueReviewJob, newReviewJobId } from '../lib/incremental_rem/review_jobs';
import { keepFocusWithRemNote } from '../lib/keep_focus_with_remnote';
import { sayNotSaved } from '../lib/notice';
import { safeRemTextToString } from '../lib/pdfUtils';
import { untilAnswered } from '../lib/track';
import { NextIcon, UndoIcon } from './buttons/AnswerIcons';
import { Button } from './buttons/Button';

/** Its name and when it was dismissed; null when it is no such item. */
function useDismissedItem(remId: string) {
  const plugin = usePlugin();
  return useTrackerPlugin(
    (rp) =>
      untilAnswered('the dismissed item', async () => {
        const rem = await rp.rem.findOne(remId);
        if (!rem || (await rem.hasPowerup(powerupCode)) || !(await rem.hasPowerup(dismissedPowerupCode))) return null;
        const name = (await safeRemTextToString(plugin, rem.text)).trim();
        const kept = await getDismissedHistoryFromRem(plugin, rem).catch(() => null);
        return { name, at: withoutLastDismissal(kept?.history ?? []).mark?.date };
      }),
    [remId]
  );
}

/** “…” was dismissed today at 15:21. */
export function DismissedNotice({ remId }: { remId: string }) {
  const plugin = usePlugin();
  const item = useDismissedItem(remId);
  // No Incremental Rem is on the screen: the one named last has left it, and the chip in the toolbar still showed its priority.
  // Next, Skip and Opt+X go by the other name (lib/queue_item_on_screen.ts).
  const isShown = !!item;
  useEffect(() => {
    if (!isShown) return;
    void plugin.storage.setSession(dismissedItemShownKey, { remId, at: Date.now() });
    void setCurrentIncrementalRem(plugin, undefined);
  }, [isShown, remId, plugin]);
  if (!item) return null;

  const name = item.name.length > 120 ? `${item.name.slice(0, 117)}…` : item.name;
  const at = item.at ? dayjs(item.at) : undefined;
  const when = !at ? '' : at.isSame(dayjs(), 'day') ? ` today at ${at.format('HH:mm')}` : ` on ${at.format('D MMMM YYYY')}`;
  return (
    <div
      {...keepFocusWithRemNote}
      style={{
        boxSizing: 'border-box', maxWidth: 600, margin: '0 auto', padding: '48px 16px', textAlign: 'center', fontSize: 15,
        lineHeight: 1.45, color: 'var(--rn-clr-content-primary)', overflowWrap: 'anywhere',
      }}
    >
      {name ? <strong>“{name}”</strong> : 'This Rem'} was dismissed{when}.
    </div>
  );
}

const face = (icon: React.ReactNode, words: string) => (
  <span style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
    {icon}
    {words}
  </span>
);

/** Bring it back, or go on. */
export function DismissedButtons({ remId }: { remId: string }) {
  const plugin = usePlugin();
  const item = useDismissedItem(remId);
  const [job, setJob] = useState<string | undefined>();
  const [movingOn, setMovingOn] = useState(false);
  // The hidden frame says in a notice why it could not be done.
  const failed = useTrackerPlugin(
    async (rp) => !!job && !!(await rp.storage.getSession<{ id: string }[]>(failedReviewJobsKey))?.some((f) => f.id === job),
    [job]
  );
  if (!item) return null;

  const isComing = !!job && !failed;
  const bringBack = async () => {
    const id = newReviewJobId(remId);
    setJob(id);
    try {
      await enqueueReviewJob(plugin, { id, kind: 'bringBack', remId, confirmedAt: Date.now() });
    } catch (error) {
      setJob(undefined);
      await sayNotSaved(plugin, 'This Rem could not be brought back. Please try again.', error);
    }
  };
  const next = async () => {
    setMovingOn(true);
    try {
      await plugin.queue.removeCurrentCardFromQueue();
    } finally {
      setMovingOn(false);
    }
  };
  return (
    <div
      {...keepFocusWithRemNote}
      style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 8, padding: '8px 16px 12px', boxSizing: 'border-box' }}
    >
      <Button
        disabled={isComing || movingOn}
        onClick={() => void bringBack()}
        title="Bring it back (Opt+X): as if you had not dismissed it, with its date, priority, Rotation and history"
      >
        {face(<UndoIcon size={16} />, isComing ? 'Bringing it back…' : 'Bring it back')}
      </Button>
      <Button disabled={isComing || movingOn} onClick={() => void next()} title="Next (Opt+T): on to the next item; this one stays dismissed">
        {face(<NextIcon size={16} />, 'Next')}
      </Button>
    </div>
  );
}
