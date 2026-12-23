import { RNPlugin, SelectionType } from '@remnote/plugin-sdk';
import { settledIncRemOnQueueScreen } from './queue_item_on_screen'; // FORK (2026-12-23, R-029)
import { selectionInQueue } from './queue_text_selection'; // FORK (2026-12-23)
import { getQueueVisibleCard } from './queue_visible_card';

/**
 * What a queue command should act on.
 *
 * Commands invoked inside the queue (`Ctrl+D`, `Ctrl+Shift+J`, …) can mean two
 * different things: "do this to the item I am reviewing" or "do this to the Rem
 * I have selected / opened in the previewer (`P`)". Resolving that consistently
 * matters because the two cases must record different things — only the item
 * actually being reviewed has a review in progress to attribute time to.
 */
export interface QueueCommandTarget {
    /** Rem the command should act on. Undefined when nothing could be resolved. */
    remId?: string;
    /** Rem id of the flashcard on screen, if the current turn is a flashcard. */
    currentCardRemId?: string;
    /**
     * The Incremental Rem the queue is showing, if this is an IncRem turn.
     * Undefined on flashcard turns — where `currentIncRemKey` still holds the
     * PREVIOUSLY injected IncRem and must never be trusted on its own.
     */
    incRemTurnRemId?: string;
    /** True when the queue is on the resolved target's own Incremental turn. */
    isActiveIncRemTurn: boolean;
    /** True when the resolved target IS the current queue item (card or IncRem). */
    isTargetingQueueContext: boolean;
}

/**
 * Resolve what a queue command should act on, preferring an explicit selection
 * over the queue item.
 *
 * The queue is on an IncRem turn only when the SDK reports no current card
 * (Plugin queue items have none) AND the session points at an injected IncRem.
 * Both halves are required — see `incRemTurnRemId` above.
 *
 * FORK (2026-10-10, reproduced live): and a third — RemNote must actually be
 * showing the plugin's item. `currentIncRemKey` is cleared only when the URL leaves
 * /flashcards, so on RemNote's own card-less screens (the finished screen,
 * checkpoints, leech prompts) it still names the LAST IncRem shown. Opt+X on the
 * finished screen dismissed that off-screen rem and stamped a second, fabricated
 * review into its history. Without the plugin screen there is no IncRem turn, so
 * a command with nothing selected now has nothing to act on.
 */
export async function resolveQueueCommandTarget(plugin: RNPlugin): Promise<QueueCommandTarget> {
    // Cluster-aware: the sibling on screen, not the cluster's anchor card.
    const card = await getQueueVisibleCard(plugin);
    // FORK (2026-12-23): without the cursor a click in the queue's view can leave behind
    // (queue_text_selection.ts); upstream reads plugin.editor.getSelection() itself.
    const sel = await selectionInQueue(plugin);
    const selType = sel?.type;

    // FORK (2026-12-23, R-029): only while RemNote shows our item, and once that item has said its
    // name — right after a click on Next or Skip the session key still names the one just left.
    const incRemTurnRemId = card ? undefined : await settledIncRemOnQueueScreen(plugin);

    // The Rem behind whatever the queue is showing right now.
    const queueItemRemId = card ? card.remId : incRemTurnRemId;

    let selectionRemIds: string[] = [];
    if (selType === SelectionType.Rem && sel && 'remIds' in sel) {
        selectionRemIds = sel.remIds;
    } else if (selType === SelectionType.Text && sel && 'remId' in sel) {
        selectionRemIds = [sel.remId];
    }

    // No selection at all means the user is looking at the queue item itself.
    const isTargetingQueueContext =
        !selType || (!!queueItemRemId && selectionRemIds.includes(queueItemRemId));

    const remId = isTargetingQueueContext ? queueItemRemId : selectionRemIds[0];

    return {
        remId,
        currentCardRemId: card?.remId,
        incRemTurnRemId,
        isActiveIncRemTurn: !!incRemTurnRemId && !!remId && remId === incRemTurnRemId,
        isTargetingQueueContext,
    };
}
