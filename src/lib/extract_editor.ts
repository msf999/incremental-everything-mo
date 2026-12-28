/**
 * Extract Editor: editing an Incremental Rem from the queue, in place.
 *
 * The queue's Extract Viewer (components/ExtractViewer.tsx) is read-only for a reason
 * found in the bundle (1.30.4, queue chunk): the queue's shell has a click handler that,
 * 20 ms after ANY click inside it, gives the focus back to the queue unless the queue or
 * one of its own children holds it. A RemNote editor embedded in the queue's card
 * (DocumentViewer, RemHierarchyEditorTree) is inside that shell but is not a child of
 * the queue's focus path, so every click into it is answered by the queue taking the
 * focus away: the caret vanishes and keys go to the queue's shortcuts.
 *
 * A floating widget is mounted at the app's root, outside the shell, and its wrapper
 * stops click propagation. An editor there keeps the focus exactly as one in the right
 * sidebar does, and while it holds it the queue's own shortcuts are off (they are
 * enabled only while the queue has the focus). So the editor is a float laid over the
 * Extract Viewer's card, where the read-only text was. It also exists on a phone, where
 * the right sidebar does not.
 *
 * It embeds DocumentViewer, RemNote's own document page: the Rem's text as the title,
 * its children below, with everything a normal editor has (formatting, clozes, `/`,
 * references, the plugin's own commands on the focused Rem).
 */
import { AppEvents, QueueItemType, ReactRNPlugin, RNPlugin } from '@remnote/plugin-sdk';
import { currentIncRemKey, EXTRACT_EDITOR_FLOAT, extractEditorFloatIdKey, extractEditorTargetKey } from './consts';
import { isQueueUrl } from './open_in_window';
import { trackAgain } from './track'; // FORK (2026-12-28)

const LOG = '[ExtractEditor]';

export interface ExtractEditorTarget {
  remId: string;
  title: string;
  /** The panel's size; the float is registered 'auto' and takes it from its content. */
  width: number;
  height: number;
  position: { top: number; left: number };
  /** A phone-sized queue: the panel keeps to the top, clear of the on-screen keyboard. */
  compact: boolean;
  at: number;
  /** FORK (2026-12-26): the queue's item it was opened for, where that is shown as its one source. */
  itemId?: string;
}

/** FORK (2026-12-26): so short a time ago that the press which finds it open was meant to open it. */
export const justOpened = (target: ExtractEditorTarget): boolean => Date.now() - target.at < 700;

/** Below this width the queue is a phone's. */
const COMPACT_PX = 520;

type Rect = { top: number; left: number; width: number; height: number };

/**
 * Where the editor goes: exactly over the viewer's card, from the queue frame's place
 * in the window and the card's place in the frame; a centred panel when either is
 * unknown. On a phone the panel keeps the card's top and width but is kept short, so
 * the on-screen keyboard (about 40% of the screen) does not cover it.
 */
export function editorPlacement(
  frame: Rect | null | undefined,
  screen: { width: number; height: number },
  card?: Rect | null
): Pick<ExtractEditorTarget, 'width' | 'height' | 'position' | 'compact'> {
  const known = (r: Rect | null | undefined): r is Rect => !!r && r.width > 0 && r.height > 0;
  if (!known(frame) || !known(card)) {
    const compact = (known(frame) ? frame.width : screen.width) < COMPACT_PX;
    const width = Math.min(900, Math.max(280, screen.width - (compact ? 8 : 48)));
    const height = Math.max(240, Math.round(screen.height * (compact ? 0.4 : 0.6)));
    return {
      width,
      height,
      position: { top: compact ? 96 : 80, left: Math.max(4, Math.round((screen.width - width) / 2)) },
      compact,
    };
  }
  const compact = frame.width < COMPACT_PX;
  const height = compact ? Math.max(200, Math.min(card.height, screen.height * 0.4)) : Math.max(240, card.height);
  return {
    width: Math.round(card.width),
    height: Math.round(height),
    position: { top: Math.round(frame.top + card.top), left: Math.round(frame.left + card.left) },
    compact,
  };
}

/** The frame this code runs in, as the host places it. Null when the host will not say. */
async function ownFrame(plugin: RNPlugin) {
  try {
    const ctx = await plugin.widget.getWidgetContext<any>();
    const instance = Number(ctx?.widgetInstanceId);
    if (!Number.isFinite(instance)) return null;
    const rect = await plugin.widget.getDimensions(instance);
    return rect && rect.width > 0 ? { top: rect.top, left: rect.left, width: rect.width, height: rect.height } : null;
  } catch (err) {
    console.warn(LOG, 'could not measure the viewer', err);
    return null;
  }
}

/**
 * Open the editor on a Rem, over the frame that asks (the queue's Extract Viewer).
 * `card` is the viewer's card element: the panel is laid over its rectangle.
 */
export async function openExtractEditor(
  plugin: RNPlugin,
  remId: string,
  title: string,
  card?: HTMLElement | null,
  itemId?: string // FORK (2026-12-26)
): Promise<void> {
  const box = card?.getBoundingClientRect();
  const placement = editorPlacement(
    await ownFrame(plugin),
    {
      width: window.screen?.availWidth || window.innerWidth || 1024,
      height: window.screen?.availHeight || window.innerHeight || 768,
    },
    box ? { top: box.top, left: box.left, width: box.width, height: box.height } : null
  );
  const target: ExtractEditorTarget = { remId, title, ...placement, at: Date.now(), itemId };
  await plugin.storage.setSession(extractEditorTargetKey, target);

  const floatId = await plugin.storage.getSession<string>(extractEditorFloatIdKey);
  const open = !!floatId && (await plugin.window.isFloatingWidgetOpen(floatId).catch(() => false));
  if (open) {
    // Already up (on another Rem, or moved): back over this card.
    await plugin.window.setFloatingWidgetPosition(floatId!, target.position).catch(() => {});
    return;
  }
  const id = await plugin.window.openFloatingWidget(EXTRACT_EDITOR_FLOAT, target.position, undefined, false);
  // FORK (2026-12-26): only the panel that is still wanted keeps its id. Two presses while RemNote was slow
  // opened two, the second id replaced the first, and that one was never closed: two editors of one Rem over
  // each other, and an empty one left behind (on a phone without RemNote's tab bar for as long).
  const now = await plugin.storage.getSession<ExtractEditorTarget>(extractEditorTargetKey);
  if (now?.at === target.at) await plugin.storage.setSession(extractEditorFloatIdKey, id);
  else await plugin.window.closeFloatingWidget(id).catch(() => {});
}

/** Close the editor; with a Rem id, only if it is showing that Rem. */
export async function closeExtractEditor(plugin: RNPlugin, remId?: string): Promise<void> {
  try {
    if (remId) {
      const target = await plugin.storage.getSession<ExtractEditorTarget>(extractEditorTargetKey);
      if (target && target.remId !== remId) return;
    }
    const floatId = await plugin.storage.getSession<string>(extractEditorFloatIdKey);
    await plugin.storage.setSession(extractEditorTargetKey, null);
    await plugin.storage.setSession(extractEditorFloatIdKey, null);
    if (floatId) await plugin.window.closeFloatingWidget(floatId).catch(() => {});
  } catch (err) {
    console.warn(LOG, 'could not close the editor', err);
  }
}

/**
 * FORK (2026-12-25, reproduced live): RemNote goes on calling the panel's text focused after the
 * panel is gone. On a computer its own queue keys (→ to skip) then did nothing until the next item
 * or a click into the queue; on a phone the queue's copy of the text took the caret over, with
 * RemNote's editing bar over the info bar. The SDK has no call that lets go of the focus, but
 * closePopup(true) puts back the focus from before the popup, and with no popup open that is none.
 * So it is asked only while a Rem has the focus: an open popup has taken the focus from the Rem it
 * was on, and is not to be closed from here. `onlyOn`: only if the focus is on that Rem's page
 * (`orUnknown`: or RemNote does not say on which page it is).
 */
async function letGoOfText(plugin: RNPlugin, onlyOn?: string, orUnknown = false): Promise<void> {
  try {
    if (!(await plugin.focus.getFocusedRem())) return;
    if (onlyOn) {
      const page = (await plugin.focus.getFocusedPortal())?._id;
      if (page !== onlyOn && !(orUnknown && !page)) return;
    }
    await plugin.widget.closePopup(true);
  } catch (err) {
    console.warn(LOG, 'could not let go of the text', err);
  }
}

/** FORK: the user is done editing (Done, ✓ Done, Ctrl+E), so the keyboard goes back to the queue. */
export async function finishExtractEditing(plugin: RNPlugin, remId?: string): Promise<void> {
  // (2026-12-26) Its own text only: a caret the user has put in a note beside the queue stays there.
  const open = await plugin.storage.getSession<ExtractEditorTarget>(extractEditorTargetKey);
  // Before the close: with Done, this frame goes with the panel, and what it has not sent with it.
  await letGoOfText(plugin, open?.remId, true);
  await closeExtractEditor(plugin, remId);
}

/**
 * The index's part: closing the editor when its card is gone.
 *
 * The Extract Viewer cannot be trusted to do it. When the queue advances or closes, the
 * host destroys the viewer's frame, and whatever its cleanup had started (the session
 * read, the close call) dies with it. The index lives all session and hears the queue's
 * events, so it closes the editor when another card loads, when the queue exits, and
 * when the window leaves the queue by any other road.
 */
export function registerExtractEditorHost(plugin: ReactRNPlugin) {
  const target = () => plugin.storage.getSession<ExtractEditorTarget>(extractEditorTargetKey).catch(() => undefined);

  // A flashcard: its event carries a card id. The plugin's own items carry none, and
  // the Incremental Rem now on screen is known only once the queue widget has rendered
  // it, after this fires: that case is the tracker below.
  plugin.event.addListener(AppEvents.QueueLoadCard, undefined, async (data: { cardId?: string } | undefined) => {
    if (data?.cardId && (await target())) await closeExtractEditor(plugin);
  });
  // Another Incremental Rem on screen (queue.tsx writes its id when it renders it).
  // The same Rem again, a re-render or a hybrid card flipping views, keeps the editor.
  // FORK (2026-12-28): both trackers here again after a refused call; deaf, they left the panel over the next item.
  trackAgain(plugin, 'the ✎ Edit panel, another item', async (rp) => {
    const current = await rp.storage.getSession<string>(currentIncRemKey);
    const open = await plugin.storage.getSession<ExtractEditorTarget>(extractEditorTargetKey);
    // FORK (2026-12-26): by the queue's item, not by the Rem in the panel. An item with one ordinary source is
    // shown as that source; its name, written again after the first letters were saved, closed the panel.
    if (!open || !current || current === (open.itemId ?? open.remId)) return;
    // … and as Done closes it: Another puts a new Rem into the same slot, which raises no event of RemNote's
    // that would take the focus off a text that is gone.
    await letGoOfText(plugin, open.remId);
    await closeExtractEditor(plugin);
  });
  plugin.event.addListener(AppEvents.QueueExit, undefined, async () => {
    if (await target()) await closeExtractEditor(plugin);
  });
  plugin.event.addListener(AppEvents.URLChange, undefined, async () => {
    if (!(await target())) return;
    const url = await plugin.window.getURL().catch(() => undefined);
    if (typeof url === 'string' && !isQueueUrl(url)) await closeExtractEditor(plugin);
  });
  // FORK (2026-12-23, R-067, reproduced live): RemNote can close the panel by itself — Escape
  // pressed while the PAGE has the focus, as after closing a popup over the panel — and tells
  // nobody. The target stayed set, so the queue went on saying "Editing over the card" with no
  // editor there, until ✓ Done or a wasted Ctrl+E. So while a target is set, ask whether its panel
  // is still open. Two misses in a row on the same panel, and none in its first moments: the
  // target is written before the panel opens, and the id stored until then is an old one's.
  const WATCH_EVERY_MS = 400;
  const WATCH_GRACE_MS = 1500;
  let watching = 0;
  const watchPanel = async (turn: number) => {
    let misses = 0;
    let away = 0; // FORK (2026-12-26): looks in a row at a screen that is not one of our items
    let lastId: string | undefined;
    while (true) {
      await new Promise((resolve) => setTimeout(resolve, WATCH_EVERY_MS));
      if (turn !== watching) return;
      const now = await target();
      if (turn !== watching || !now) return;
      if (Date.now() - now.at < WATCH_GRACE_MS) continue;
      // FORK (2026-12-26): RemNote's finished screen, after the last item: it raises no event, and the panel
      // stayed over it, with what was typed still going into the item.
      const screen = await plugin.queue.getCurrentQueueScreenType().catch(() => QueueItemType.Plugin);
      away = screen === QueueItemType.Plugin ? 0 : away + 1;
      if (away >= 2) {
        if (turn !== watching) return;
        await letGoOfText(plugin, now.remId);
        await closeExtractEditor(plugin, now.remId);
        return;
      }
      const floatId =
        (await plugin.storage.getSession<string>(extractEditorFloatIdKey).catch(() => undefined)) || undefined;
      // A call that fails says nothing about the panel: taken as open.
      const isOpen = !!floatId && (await plugin.window.isFloatingWidgetOpen(floatId).catch(() => true));
      misses = isOpen ? 0 : floatId === lastId ? misses + 1 : 1;
      lastId = floatId;
      if (misses < 2) continue;
      if (turn !== watching) return;
      console.log(LOG, 'the panel is gone without a word: back to the read-only view');
      await letGoOfText(plugin, now.remId);
      await closeExtractEditor(plugin, now.remId);
      return;
    }
  };
  trackAgain(plugin, 'the ✎ Edit panel, its watch', async (rp) => {
    const open = await rp.storage.getSession<ExtractEditorTarget>(extractEditorTargetKey);
    const turn = ++watching;
    if (open) void watchPanel(turn).catch((err) => console.warn(LOG, 'the watch on the panel stopped', err));
  });
  // One left from before a plugin reload has no viewer under it any more.
  void closeExtractEditor(plugin);
}
