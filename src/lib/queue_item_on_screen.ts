// lib/queue_item_on_screen.ts
// FORK-ONLY (2026-12-23, R-029). Which Incremental Rem the queue is showing, for the commands.
//
// `currentIncRemKey` names the last Incremental Rem the queue widget showed. A command that
// trusts it alone acts on the wrong Rem in three ways, each reproduced live:
//
//  1. It outlives the item. On a flashcard, a checkpoint or RemNote's finished screen it still
//     names the last Incremental Rem: Opt+P on the finished screen opened that Rem's priority,
//     Ctrl+Shift+H its history (UPSTREAM_ISSUES.md #15, #23, #25). So RemNote is asked first
//     whether its screen is a plugin item.
//  2. It lags. After the queue has moved on, the next item's widget needs 0.1 to 0.5 s to load
//     and write its name. RemNote's QueueLoadCard reaches this frame a few ms after every advance,
//     whatever caused it (a button of the answer row, RemNote's own keys, a shortcut, the queue
//     widget's own skips), so between that event and the next write the name is known to be old.
//  3. It is about to be old. Next saves for about 0.2 s before it moves the queue on, and the
//     answer row runs in another frame, where the shortcuts' in-flight guard (action_guard.ts)
//     does not reach. The row names the Rem it is working on in `queueRowActionKey` meanwhile.
//     A shortcut that is saving names its Rem to the guard (2026-12-26): Ctrl+J pressed right after
//     Opt+T opened for the item just reviewed, and its Accept rescheduled that one and took the next
//     one away.
//
// What it cost (1.0.317, test account): Skip, Next or Previous clicked and Opt+T pressed 50 ms later
// recorded a review of the item just left and took the next item away unreviewed.
//
// A shortcut that works on the item itself is DROPPED while the item is not settled (nobody can mean the
// one that is only just appearing): Next, Skip, Another, Open, and the preview (Ctrl+P) and ✎ Edit (Ctrl+E)
// with them. A command that opens a popup about it WAITS for the item instead.
//
// The two timestamps below live in the frame that runs the commands (the index widget), which must
// call registerQueueItemTracking. In any other frame they stay 0 and only rule 1 applies.

import { AppEvents, QueueItemType, RNPlugin } from '@remnote/plugin-sdk';
import { currentIncRemKey, dismissedItemShownKey, DismissedItemShown, queueRowActionKey, QueueRowAction } from './consts';
import { actionWorksOn } from './action_guard'; // (2026-12-26)
import { trackAgain } from './track'; // (2026-12-28)

/** The new item's widget has always announced itself well within this. */
const LOADING_MAX_MS = 1500;
/** A row action still marked after this died with its frame, or hangs: not waited for. */
const ROW_ACTION_MAX_MS = 8000;
/** How long a popup command waits for the item to settle. */
const WAIT_MAX_MS = 2500;
const WAIT_STEP_MS = 40;

/** When RemNote last put an item of ours (or one it does not name) on the screen. */
let loadedAt = 0;
/** When a queue widget last wrote its Rem's name. */
let announcedAt = 0;
/** When the queue's screen last changed: any card, or another Rem in the same slot (🔄). */
let changedAt = 0;
let lastAnnounced: string | undefined;
const onChange: (() => void)[] = [];

/** Anything noted before this belongs to an item that has left the screen. */
export const queueItemChangedAt = (): number => changedAt;

/** (2026-12-27) Runs `fn` whenever that time moves on (lib/second_press.ts). */
export const onQueueItemChange = (fn: () => void): void => void onChange.push(fn);

function itemHasChanged(): void {
  changedAt = Date.now();
  for (const fn of onChange) fn();
}

/** When RemNote last put something else on its queue screen (0: a flashcard). */
export const queueItemLoadedAt = (): number => loadedAt;

export function registerQueueItemTracking(plugin: RNPlugin): void {
  plugin.event.addListener(AppEvents.QueueLoadCard, undefined, (data: { cardId?: string } | undefined) => {
    // A flashcard's event carries its card id: nothing of ours is coming.
    loadedAt = data?.cardId ? 0 : Date.now();
    itemHasChanged();
  });
  // (2026-12-28) Again after a refused read: deaf, this tracker left `announcedAt` standing, and from the next item
  // on every key of the queue found no item on the screen until the plugin was restarted.
  trackAgain(plugin, 'the item on the screen', async (rp) => {
    const name = (await rp.storage.getSession<string>(currentIncRemKey)) || undefined;
    if (name) announcedAt = Date.now();
    if (name && name !== lastAnnounced) itemHasChanged();
    lastAnnounced = name;
  });
}

/** Rule 2: RemNote has moved on, and the item now on screen has not said its name yet. */
function itemIsLoading(): boolean {
  return loadedAt > announcedAt && Date.now() - loadedAt < LOADING_MAX_MS;
}

/** Rule 3: a button of the answer row is working on this Rem and has not moved the queue on yet. */
async function rowIsBusyWith(plugin: RNPlugin, remId: string): Promise<boolean> {
  const row = await plugin.storage.getSession<QueueRowAction | null>(queueRowActionKey);
  return !!row && row.remId === remId && row.at >= loadedAt && Date.now() - row.at < ROW_ACTION_MAX_MS;
}

export interface QueueItemOnScreen {
  /** The Incremental Rem on the queue's screen; undefined on any other screen. */
  remId?: string;
  /** False while `remId` is, or is about to be, the item just left. */
  settled: boolean;
}

/** The Incremental Rem on the queue's screen now, and whether that can be trusted. */
export async function incRemOnQueueScreen(plugin: RNPlugin): Promise<QueueItemOnScreen> {
  if ((await plugin.queue.getCurrentQueueScreenType()) !== QueueItemType.Plugin) return { settled: true };
  const remId = (await plugin.storage.getSession<string>(currentIncRemKey)) || undefined;
  // (2026-12-26) The new item has not said its name in 1.5 s, on a very slow device say: the one known is
  // the item left, and a press on what looks like an empty screen recorded a review of it.
  if (loadedAt > announcedAt && !itemIsLoading()) return { settled: true };
  const busy = !!remId && (actionWorksOn() === remId || (await rowIsBusyWith(plugin, remId)));
  return { remId, settled: !itemIsLoading() && !busy };
}

/**
 * (2026-12-31) The dismissed item on the queue's screen, gone back to with Previous or Cmd+Z: its card says so itself
 * (components/DismissedItem.tsx) and takes the name of the item left away. Undefined on any other screen.
 */
export async function dismissedItemOnScreen(plugin: RNPlugin): Promise<string | undefined> {
  if ((await plugin.queue.getCurrentQueueScreenType()) !== QueueItemType.Plugin) return undefined;
  if (await plugin.storage.getSession<string>(currentIncRemKey)) return undefined;
  const shown = await plugin.storage.getSession<DismissedItemShown | null>(dismissedItemShownKey);
  return shown && shown.at >= loadedAt ? shown.remId : undefined;
}

/**
 * incRemOnQueueScreen for a command that opens or shows something: waits until the item has settled, at most
 * 2.5 s, so that it opens for the item now on screen and not for the one just left.
 */
export async function settledIncRemOnQueueScreen(plugin: RNPlugin): Promise<string | undefined> {
  const until = Date.now() + WAIT_MAX_MS;
  let now = await incRemOnQueueScreen(plugin);
  while (!now.settled && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, WAIT_STEP_MS));
    now = await incRemOnQueueScreen(plugin);
  }
  return now.remId;
}
