/**
 * FORK-ONLY (Deviation 16, 2026-10-10): Another — a different due Incremental Rem in the queue slot
 * on screen, right away, with no review of the one set aside and no trip through the flashcards.
 *
 * RemNote decides its next item one slot ahead, so the plugin cannot make it move on to another
 * Incremental Rem. It keeps RemNote's slot instead and changes which Rem its own widgets show there.
 *
 * A new shuffle (2026-12-23, owner request): each press draws from a fresh shuffle of everything due
 * in this queue, and the item set aside goes back in, so it can come up again later. Before, Another
 * took the next item of the queue's own order and dropped the one on screen for the rest of the visit.
 * So one Rem can now be on screen in two slots of a visit, and a slot can no longer be known by its
 * Rem: GetNextCard numbers every item it hands out (`ieSlot`). RemNote keeps the item as it was given
 * and shows it to the widgets as `queueCardData`, also on the way back with Previous (read in RemNote
 * 1.30's code, and seen live).
 */
import { RNPlugin } from '@remnote/plugin-sdk';
import { currentIncRemKey, queueSlotSwapKey, queueSwapRequestKey, QueueSlotSwap } from './consts';
import { applyPriorityWeightedLottery } from './sorting';

/** The last few set aside stay out of the next draws: this many, or half of what is due in a small queue. */
const REST = 5;

export const newSlotId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

/** The part of a queue widget's context that names its slot. */
type SlotContext = { remId?: string; queueCardData?: { ieSlot?: string } };

/** The slot a queue widget is drawn in. Without a number (another RemNote version) its Rem names it. */
export const slotOf = (ctx: SlotContext): string | undefined => ctx.queueCardData?.ieSlot ?? ctx.remId;

/** The Rem to show in that slot: the one Another put there, else RemNote's own. */
export function remInSlot(ctx: SlotContext, swap: QueueSlotSwap | null): string | undefined {
  const slot = slotOf(ctx);
  return (slot && swap?.slots?.[slot]) || ctx.remId;
}

/**
 * The order Another draws from: a shuffle of all of `due` in which a higher priority is more likely to
 * come early (the queue's own lottery, over the whole list whatever the queue's randomness is). The
 * last few set aside follow, oldest first, so that none comes straight back. `due` is sorted by
 * priority.
 *
 * In Practice in Order it is in the document's order and stays so, and everything set aside waits at
 * the end: pressing on goes through the whole document, then round again. (With only the last few
 * waiting, seven items went 1, 3, 4, 5 and back to 1; the last two were never offered.)
 */
export function orderForAnother<T extends { remId: string }>(
  due: T[],
  aside: string[],
  options: { inOrder: boolean; weightK: number }
): T[] {
  const waiting = aside.filter((id) => due.some((x) => x.remId === id));
  const atTheEnd = options.inOrder ? waiting.length : Math.min(REST, Math.floor(due.length / 2));
  const last = waiting.slice(Math.max(0, waiting.length - atTheEnd));
  const order = due.filter((x) => !last.includes(x.remId));
  if (!options.inOrder) applyPriorityWeightedLottery(order, 1, options.weightK);
  return [...order, ...last.flatMap((id) => due.filter((x) => x.remId === id))];
}

export type AnotherIncRemResult =
  | { outcome: 'swapped'; showRemId: string }
  /** RemNote held the only other one for its next slot: the queue has moved on to it. */
  | { outcome: 'next' }
  | { outcome: 'none' }
  /** The queue moved on by itself while another was looked for (2026-12-26): nothing was changed. */
  | { outcome: 'gone' }
  /** No answer within 6 s: the plugin is still starting. */
  | { outcome: 'timeout' };

export const NO_OTHER_ITEM_MESSAGE = 'This is the only Incremental Rem due in this queue.';
export const ANOTHER_TIMEOUT_MESSAGE = 'Could not fetch another item — please try again.';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Asks the index widget, which knows what is due and what was shown, for another item. */
export async function requestAnotherIncRem(
  plugin: RNPlugin,
  currentRemId: string
): Promise<AnotherIncRemResult> {
  const nonce = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  await plugin.storage.setSession(queueSwapRequestKey, { currentRemId, nonce });
  const deadline = Date.now() + 6000; // the tracker looks for up to 5 s
  while (Date.now() < deadline) {
    const res = await plugin.storage.getSession<QueueSlotSwap | null>(queueSlotSwapKey);
    if (res && res.nonce === nonce) {
      if (res.next) {
        await plugin.queue.removeCurrentCardFromQueue(); // nothing after this runs in the answer row
        return { outcome: 'next' };
      }
      if (res.gone) return { outcome: 'gone' };
      if (!res.showRemId) return { outcome: 'none' };
      // Do not hand control back until the queue widget is showing the new rem. It
      // writes currentIncRemKey when it renders it, and every queue keyboard command
      // targets currentIncRemKey — so a Next pressed a beat too early (Opt+R, Opt+T)
      // would otherwise review the rem that was just set aside. Bounded: a slow
      // render only delays the release, it never fails the swap.
      const until = Date.now() + 1500;
      while (
        Date.now() < until &&
        (await plugin.storage.getSession<string>(currentIncRemKey)) !== res.showRemId
      ) {
        await sleep(50);
      }
      return { outcome: 'swapped', showRemId: res.showRemId };
    }
    await sleep(80);
  }
  return { outcome: 'timeout' };
}
