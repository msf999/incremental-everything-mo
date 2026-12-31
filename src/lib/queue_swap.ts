/**
 * FORK-ONLY (Deviation 16, 2026-10-10): Another — a different due Incremental Rem in the queue slot
 * on screen, right away, with no review of the one set aside and no trip through the flashcards.
 *
 * RemNote decides its next item one slot ahead, so the plugin cannot make it move on to another
 * Incremental Rem. It keeps RemNote's slot instead and changes which Rem its own widgets show there.
 *
 * A new list each time (2026-12-23 and 2026-12-30, owner requests): each press draws from a list made anew of
 * everything due in this queue, as the queue itself makes it, and the item set aside goes back in, so it can come up
 * again later. Before, Another took the next item of the queue's own order and dropped the one on screen for the rest
 * of the visit. So one Rem can now be on screen in two slots of a visit, and a slot can no longer be known by its
 * Rem: GetNextCard numbers every item it hands out (`ieSlot`). RemNote keeps the item as it was given
 * and shows it to the widgets as `queueCardData`, also on the way back with Previous (read in RemNote
 * 1.30's code, and seen live).
 */
import { RNPlugin } from '@remnote/plugin-sdk';
import { currentIncRemKey, queueSlotSwapKey, queueSwapRequestKey, QueueSlotSwap } from './consts';
import { applyPriorityWeightedLottery } from './sorting';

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
 * The order Another draws from: the list the queue itself would make now (2026-12-30, owner request: "using the
 * priority settings and mixing we have established"). `due` is sorted by priority, and the queue's own lottery mixes
 * as much of it as the Sorting Criteria say (`randomness`). Until then all of it was mixed, whatever they said.
 *
 * What was set aside follows, oldest first: it comes back once the rest has been shown (the one RemNote holds for its
 * next slot among them: movesOnToHeld). With the last five alone waiting, thirty presses on the owner's 2,029 due items
 * went round the same thirteen.
 *
 * In Practice in Order it is in the document's order and stays so: pressing on goes through the whole document,
 * then round again.
 */
export function orderForAnother<T extends { remId: string }>(
  due: T[],
  aside: string[],
  options: { inOrder: boolean; randomness: number; weightK: number }
): T[] {
  const byId = new Map(due.map((x): [string, T] => [x.remId, x]));
  const waiting = aside.flatMap((id) => byId.get(id) ?? []);
  const order = due.filter((x) => !aside.includes(x.remId));
  if (!options.inOrder) applyPriorityWeightedLottery(order, options.randomness, options.weightK);
  return [...order, ...waiting];
}

/**
 * What is set aside after a press: the one left joins the others. One that had been set aside comes only when all the rest
 * has been shown (above), so with it a new round begins and the others are back in the list. The one the round before
 * ended with is the exception (`roundEnd`): set aside when this round began, it is the last of this one, not the first of
 * the next (2026-12-30: taken for that, from the third round on one was left out now and then while others came twice).
 * No rounds in Practice in Order, where the oldest first is the document's order.
 */
export function asideAfter(
  aside: string[],
  left: string,
  drawn: string | null,
  inOrder: boolean,
  roundEnd: string | null = null
): { aside: string[]; roundEnd: string | null } {
  const newRound = !inOrder && drawn !== null && drawn !== roundEnd && aside.includes(drawn);
  if (newRound) return { aside: [left], roundEnd: left };
  return { aside: [...aside.filter((id) => id !== left && id !== drawn), left], roundEnd: drawn === roundEnd ? null : roundEnd };
}

/**
 * Whether the queue moves on to the item RemNote holds for its next slot, in place of showing `drawn` in this one
 * (2026-12-30, owner request). That item is never drawn, so that it does not come twice. But once all the others had been
 * shown Another brought back what had been set aside before that one had been seen at all, and of three items it went to
 * and fro between two. So it comes before what was set aside, or in its turn when it was set aside itself.
 *
 * `inDocument` (2026-12-31): the document's order, for Practice in Order. Without flashcards RemNote always holds the next item
 * of the document there, so with a b c d e Another went from a to c, and b came last.
 */
export function movesOnToHeld(held: string | null, drawn: string | null, aside: string[], inDocument?: string[]): boolean {
  if (!held) return false;
  if (!drawn) return true;
  const turnOf = (id: string) => aside.indexOf(id); // -1: never set aside
  if (inDocument && turnOf(held) < 0 && turnOf(drawn) < 0) {
    const place = inDocument.indexOf(held);
    return place >= 0 && place < inDocument.indexOf(drawn);
  }
  return turnOf(drawn) >= 0 && turnOf(held) < turnOf(drawn);
}

export type AnotherIncRemResult =
  | { outcome: 'swapped'; showRemId: string }
  /** The one RemNote holds for its next slot was to come: the queue has moved on to it (movesOnToHeld). */
  | { outcome: 'next' }
  | { outcome: 'none' }
  /** The queue moved on by itself while another was looked for (2026-12-26): nothing was changed. */
  | { outcome: 'gone' }
  /** No answer within 6 s: the plugin is still starting. */
  | { outcome: 'timeout' };

// (2026-12-31) Not "the only one due": what this visit has shown already is due as well, and the counter says so.
export const NO_OTHER_ITEM_MESSAGE = 'No other Incremental Rem is left for this visit to the queue.';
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
