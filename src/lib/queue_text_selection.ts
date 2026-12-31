// lib/queue_text_selection.ts
// FORK-ONLY (2026-12-23, R-036). What is selected in the queue, for the commands: words RemNote no longer
// knows of (kept here for Opt+X), and a cursor it still knows of though nobody put it there (ignored).
//
// THE WORDS.
// RemNote's queue takes the focus back 20 ms after every click inside it (lib/extract_editor.ts has
// that story), and what the SDK calls the selection goes with the focus: `plugin.editor.getSelection()`
// answers from about 10 to 30 ms after the click and then says that nothing is selected, while the words
// stay highlighted on the page. So Opt+X on a phrase in the queue's document saw no selection and asked
// for a second press to dismiss the item, instead of extracting the phrase (seen live on RemNote 1.30.18,
// 5 of 5; the selection stays only when words that are highlighted already are selected once more).
//
// So the selection is read while it lasts, and kept until
//  - other text is clicked (RemNote then reports a caret, an empty range) or selected;
//  - another item comes on screen;
//  - Opt+X has used it;
//  - a minute has passed: a click on an empty part of the page can take the highlight away without a
//    word to plugins, so it must not be kept for ever;
//  - its Rem no longer has those words.
// A click on the answer row, on the plugin's own surfaces or on RemNote's header leaves the highlight
// where it is, reports nothing, and so leaves what is kept here too (seen live).
//
// It lives in the module memory of the index widget, where the listener and the commands both run.

import {
  AppEvents,
  RemSelection,
  RNPlugin,
  RichTextInterface,
  SelectionType,
  TextSelection,
} from '@remnote/plugin-sdk';
import {
  extractEditorTargetKey,
  queueShownDocumentKey,
  QueueShownDocument,
  IncRemPreviewOpen,
  incRemPreviewOpenKey,
  queueWidgetInstanceKey,
} from './consts';
import { isMobileApp } from './mobile_experiments';
import { incRemOnQueueScreen, queueItemChangedAt } from './queue_item_on_screen';

const KEPT_MAX_MS = 60_000;
/** How long after a selection event the words are looked for, and how often. */
const LOOK_MAX_MS = 80;
const LOOK_STEP_MS = 3;

interface Point {
  path: number;
  offset: number;
}
/** What RemNote sends with the event: where the selection is (not in which Rem); empty when only the focus moved. */
type SelectionEvent = { anchor?: Point; focus?: Point } | undefined;

let kept: { selection: TextSelection; at: number } | null = null;
/** Where the words selected last are, as RemNote's event gives it; null for a caret. */
let place: string | null = null;
/** They have been extracted: the same words reported once more are not selected anew. */
let used = false;
let looking = false;

export function registerQueueWordsTracking(plugin: RNPlugin): void {
  plugin.event.addListener(AppEvents.EditorSelectionChanged, undefined, (event: SelectionEvent) => {
    const { anchor, focus } = event ?? {};
    if (!anchor || !focus) return;
    const now = `${anchor.path}:${anchor.offset}-${focus.path}:${focus.offset}`;
    const isCaret = anchor.path === focus.path && anchor.offset === focus.offset;
    // The same words are reported again and again while the focus goes back and forth.
    if (!isCaret && now === place && (kept || used)) return;
    place = isCaret ? null : now;
    kept = null;
    used = false;
    if (place && !looking) void look(plugin);
  });
}

async function look(plugin: RNPlugin): Promise<void> {
  looking = true;
  try {
    let wanted = place;
    let until = Date.now() + LOOK_MAX_MS;
    while (place && Date.now() < until) {
      const answer = await plugin.editor.getSelection().catch(() => undefined);
      if (place !== wanted) {
        // Another selection meanwhile (a drag goes through many): this answer may be the old one's.
        wanted = place;
        until = Date.now() + LOOK_MAX_MS;
        continue;
      }
      if (answer?.type === SelectionType.Text && answer.range.start !== answer.range.end) {
        kept = { selection: answer, at: Date.now() };
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, LOOK_STEP_MS));
    }
  } finally {
    looking = false;
  }
}

/**
 * What a piece of rich text is: its kind, and its id, text or address. (2026-12-31) Two copies of one thing are told by this:
 * what the editor gives as selected carries an `elementId` on each piece, which the Rem's own text does not have.
 */
export const whatItIs = (item: any): string => JSON.stringify([item?.i, item?._id ?? item?.text ?? item?.url]);

const plain = (text: RichTextInterface | undefined): string =>
  (text ?? []).map((item: any) => (typeof item === 'string' ? item : item.i === 'm' ? item.text || '' : '')).join('');

/** The words highlighted in the item on screen, when RemNote itself no longer knows of them. */
export async function wordsSelectedInQueue(plugin: RNPlugin): Promise<TextSelection | undefined> {
  const now = kept;
  if (!now || Date.now() - now.at > KEPT_MAX_MS || now.at < queueItemChangedAt()) return undefined;
  const words = plain(now.selection.richText);
  const rem = await plugin.rem.findOne(now.selection.remId);
  if (!rem || !now.selection.richText.length) return undefined;
  const sides = [rem.text, rem.backText];
  // (2026-12-31) A formula, a picture or a reference alone has no words: is the thing itself still in the line? Thrown away,
  // Opt+X on a formula asked to dismiss the item.
  const stillThere = words
    ? sides.some((side) => plain(side).includes(words))
    : now.selection.richText.every((item) => sides.some((side) => side?.some((one) => whatItIs(one) === whatItIs(item))));
  return stillThere ? now.selection : undefined;
}

/** They have been extracted. */
export function forgetWordsSelectedInQueue(): void {
  kept = null;
  used = true;
}

// THE CURSOR NOBODY PUT THERE (2026-12-23, reproduced live).
//
// The queue's document cannot be typed into (lib/queue_docview.ts), and a click in it leaves no cursor,
// because the queue takes the focus back. But when the click comes within about 0.2 s of a scroll, the
// line's editor gets the focus AFTER the queue has taken it, and RemNote goes on calling that line
// focused until the next click, with nothing to see on the page. Opt+X then made that line incremental
// instead of asking about the item on screen; Opt+P, Reschedule and Repetition History opened for the
// line. Closing a sidebar while the cursor is in the item's document there leaves the same.
//
// It says nothing about what the user means, so in the queue it counts as no selection. A cursor they did
// put somewhere differs in one of these:
//  - it is in another document than the item on screen;
//  - RemNote's previewer has the focus: RemNote then names no focused pane;
//  - the ✎ Edit panel or the preview popup (Ctrl+P) is open: they lie over the view, and there RemNote
//    does name the pane behind them;
//  - it is beside the queue widget's frame: the right sidebar, another pane. Only sideways, because the
//    leftover scrolls out of the frame with its line.
// In RemNote's phone and tablet apps the view can be typed into (ExtractViewer), so there it counts.

/**
 * (2026-12-31, reproduced live with answers that took 0.4 s) The popup says "I am open" four times a second. Its last word was
 * believed for 0.7 s, counted from when all the questions below were answered: with RemNote standing still for half a second it
 * looked like an old one, and Cmd/Ctrl+→ in a line being typed recorded a review. Too long costs one press that does nothing.
 */
const PREVIEW_BELIEVED_MS = 3000;

export async function isLeftInQueueView(plugin: RNPlugin): Promise<boolean> {
  if (isMobileApp) return false;
  const asked = Date.now();
  const [{ remId }, shownDocument, pane, editing, preview, drawn] = await Promise.all([
    incRemOnQueueScreen(plugin),
    plugin.focus.getFocusedPortal(),
    plugin.window.getFocusedPaneId(),
    plugin.storage.getSession(extractEditorTargetKey),
    plugin.storage.getSession<IncRemPreviewOpen | null>(incRemPreviewOpenKey),
    plugin.storage.getSession<QueueShownDocument | null>(queueShownDocumentKey),
  ]);
  // (2026-12-26) An item with one ordinary source is shown as that source: the page is another Rem's.
  const page = drawn?.itemId === remId ? drawn?.documentId : remId;
  if (!remId || shownDocument?._id !== page || !pane || editing) return false;
  if (preview && asked - preview.at < PREVIEW_BELIEVED_MS) return false;
  const instance = await plugin.storage.getSession<number | null>(queueWidgetInstanceKey);
  const [cursor, frame] = await Promise.all([
    plugin.editor.getCaretPosition().catch(() => undefined),
    typeof instance === 'number' ? plugin.widget.getDimensions(instance).catch(() => undefined) : undefined,
  ]);
  if (!cursor || !frame) return true;
  return cursor.left >= frame.left && cursor.left <= frame.left + frame.width;
}

/** `plugin.editor.getSelection()` for a command in the queue: without a cursor nobody put there. */
export async function selectionInQueue(plugin: RNPlugin): Promise<RemSelection | TextSelection | undefined> {
  const selection = await plugin.editor.getSelection();
  return selection?.type === SelectionType.Text && (await isLeftInQueueView(plugin)) ? undefined : selection;
}
