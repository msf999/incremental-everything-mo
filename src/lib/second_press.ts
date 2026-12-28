// lib/second_press.ts
// FORK-ONLY (2026-12-27, owner request). In the queue Opt+X asks before it dismisses, and a second press within a few
// seconds does it (toggle_incremental.ts). What it asks stands on a small card at the top of the window
// (widgets/second_press_float.tsx).
//
// It was a toast. RemNote shows one toast of a plugin every ten seconds and drops the others, so an Opt+X less than ten
// seconds after any message of the plugin's, its own last one included, showed nothing, and the press after that
// dismissed the item without a word (reproduced live, 1.0.320).
//
// The rule: a second press counts as long as the card is up, and no longer. The card goes when its time is over, when
// Opt+X has done something, when another item comes on screen, and when the queue is left or finished.
//
// All of this lives in the module memory of the index widget, where the commands run.

import { AppEvents, RNPlugin } from '@remnote/plugin-sdk';
import { pluginIframeSelector, SECOND_PRESS_FLOAT, secondPressKey } from './consts';
import { onQueueItemChange } from './queue_item_on_screen';

/** How long a second press counts. */
const COUNTS_MS = 6000;
/** How often RemNote is asked whether its queue still shows the same kind of screen. */
const LOOK_EVERY_MS = 250;
/** Where the card opens: under RemNote's toasts, which lie at the top right. SECOND_PRESS_CSS moves it from there. */
const WITHOUT_CSS = { top: 96, right: 16 };

/**
 * The card's place: at the top, in the middle. Near what the eye is on, and clear of RemNote's toasts, which would lie
 * over it (z 999; a float's wrapper is z 50). The SDK takes distances in pixels only, and no frame of the plugin's knows
 * how wide the window is. The mouse goes through the card to what is under it: a click on it would take the keyboard
 * into its frame, where RemNote does not hear the second press.
 */
const SECOND_PRESS_CSS = `
  div.absolute.z-50:has(${pluginIframeSelector}[src*="widgetName=${SECOND_PRESS_FLOAT}&"]) {
    top: calc(var(--safe-area-inset-top, 0px) + 4px) !important;
    right: auto !important;
    left: 50% !important;
    transform: translateX(-50%);
    pointer-events: none !important;
  }
  ${pluginIframeSelector}[src*="widgetName=${SECOND_PRESS_FLOAT}&"] {
    pointer-events: none !important;
    color-scheme: light !important; /* the page in it is see-through */
  }
`;

/** What the card shows; it hides itself at `until`. */
export interface SecondPressCard {
  message: string;
  until: number;
}

interface Question {
  plugin: RNPlugin;
  key: string;
  until: number;
}

/** (2026-12-28) Without the card on the screen a press answers only this soon after the first: two quick presses. */
const QUICK_MS = 400;

let asked: Question | null = null;
let floatId: string | undefined;
/** RemNote gave no card, and the question went up as a toast. */
let asToast = false;
/** The card is opened and closed one after the other, however fast the presses follow. */
let turn: Promise<void> = Promise.resolve();
/** Done once, at the first question. */
let prepared: Promise<void> | undefined;

const inTurn = (step: () => Promise<void>): void => {
  turn = turn.then(step).catch((error) => console.warn('[SecondPress]', error));
};

async function prepare(plugin: RNPlugin): Promise<void> {
  onQueueItemChange(endSecondPress);
  plugin.event.addListener(AppEvents.URLChange, undefined, endSecondPress);
  await plugin.app.registerCSS('second-press-card', SECOND_PRESS_CSS);
}

/**
 * Whether this press answers the question that is up. `key` says what the press is for: a press on something else
 * asks anew.
 */
export async function isSecondPress(key: string): Promise<boolean> {
  const question = asked;
  // The time is asked for here as well: Chrome holds back the timers of a frame nobody sees, up to a second or two.
  if (question?.key !== key || Date.now() >= question.until) return false;
  // RemNote can close the card by itself, on Escape say. Without an id it is only just opening (two quick presses),
  // or a toast stands in for it: then the time alone decides. (2026-12-28, reproduced live) A card that is slow to open
  // cannot have been read: pressed again after a second, because nothing seemed to happen, the item was dismissed.
  if (!floatId && !asToast && Date.now() - (question.until - COUNTS_MS) > QUICK_MS) return false;
  const isUp = !floatId || (await question.plugin.window.isFloatingWidgetOpen(floatId).catch(() => true));
  return isUp && asked === question;
}

/** Puts `message` on the card. Nothing waits for it: the second press may come at once. */
export function askForSecondPress(plugin: RNPlugin, key: string, message: string): void {
  const question: Question = { plugin, key, until: Date.now() + COUNTS_MS };
  asked = question;
  asToast = false;
  // Without it the card opens all the same, only not in its place.
  prepared ??= prepare(plugin).catch((error) => console.warn('[SecondPress] not prepared', error));
  inTurn(async () => {
    await prepared;
    if (asked !== question) return; // answered already
    try {
      const card: SecondPressCard = { message, until: question.until };
      await plugin.storage.setSession(secondPressKey, card);
      const isUp = !!floatId && (await plugin.window.isFloatingWidgetOpen(floatId).catch(() => false));
      if (!isUp) floatId = await plugin.window.openFloatingWidget(SECOND_PRESS_FLOAT, WITHOUT_CSS, undefined, false);
    } catch (error) {
      console.warn('[SecondPress] no card, so a toast', error);
      floatId = undefined;
      asToast = true;
      await plugin.app.toast(message);
    }
  });
  void watch(question);
}

/** The question is over: answered, too late, or what it was about has gone. */
export function endSecondPress(): void {
  if (!asked) return;
  const { plugin } = asked;
  asked = null;
  inTurn(async () => {
    const id = floatId;
    floatId = undefined;
    await plugin.storage.setSession(secondPressKey, null);
    if (id) await plugin.window.closeFloatingWidget(id);
  });
}

/** Ends the question when its time is over, and on RemNote's finished screen, which comes without any event. */
async function watch(question: Question): Promise<void> {
  const screenType = () => question.plugin.queue.getCurrentQueueScreenType().catch(() => undefined);
  const screen = await screenType();
  while (asked === question && Date.now() < question.until) {
    await new Promise((resolve) => setTimeout(resolve, Math.min(LOOK_EVERY_MS, question.until - Date.now())));
    if (asked === question && (await screenType()) !== screen) break;
  }
  if (asked === question) endSecondPress();
}
