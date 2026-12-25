/**
 * FORK-ONLY (2026-12-23, owner request: "it should not show the next card").
 *
 * Opening the queue's item in RemNote: Open, Ctrl+G and the offset picker's Open, once the review is saved.
 *
 * The queue is not moved on first. RemNote leaves the queue page when it opens a Rem from there, and builds
 * the queue anew when you come back; the item, reviewed by then, is not due and is not served again. Moving
 * on as well, which Ctrl+G did before it opened the Rem, only showed the next card until the document took
 * its place (about 90 ms on a fast Mac with a small knowledge base).
 */
import type { PluginRem, RNPlugin } from '@remnote/plugin-sdk';
import { determineIncRemType } from './incRemHelpers';
import { isQueuePage } from './queue_url';

/** RemNote answers `openRem` before it has worked out where the Rem lives and gone there. */
const LEAVE_LIMIT_MS = 5000;

/**
 * Opens `rem`. True once RemNote has left the queue; a widget of the queue goes with it, so nothing after
 * this runs there. False, after a toast, when it has not: the item is then still on screen.
 */
export async function openFromQueue(plugin: RNPlugin, rem: PluginRem, limitMs = LEAVE_LIMIT_MS): Promise<boolean> {
  try {
    if ((await determineIncRemType(plugin, rem)) === 'pdf-note') await rem.openRemAsPage();
    else await plugin.window.openRem(rem);
    const until = Date.now() + limitMs;
    do {
      if (!isQueuePage(await plugin.window.getURL())) return true;
      await new Promise((resolve) => setTimeout(resolve, 100));
    } while (Date.now() < until);
    console.warn('[OpenFromQueue] RemNote is still in the queue', rem._id);
  } catch (error) {
    console.error('[OpenFromQueue] could not open the Rem', error);
  }
  await plugin.app.toast('RemNote did not open this Rem, so it stays here. Try Open again.');
  return false;
}
