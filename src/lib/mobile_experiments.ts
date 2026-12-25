// lib/mobile_experiments.ts
// MOBILE-EXPERIMENT. FORK-ONLY. Phone-only changes to the queue, each switchable on its own.
//
// The problem (owner's screenshots of 2026-08-21 and 2026-11-14): in RemNote's phone app
// the queue body stayed white for some Incremental Rems. The queue body is RemNote's own
// document page, which RemNote draws in an overlay it lays over the plugin's frame (the
// SDK's DocumentViewer). On a phone that page throws for a Document ("No QueryClient
// set", from its Share / Publish popover), and RemNote leaves the overlay empty. M7 draws
// a Document with RemNote's hierarchy tree instead, which does not use that page.
// DEVIATIONS.md (Deviation 17) has the rest.
//
// Seen working on the owner's iPhone: M1, M2 and M7 (RemNote-IOS 1.30.2, 2026-11-21), M8's
// hidden page header and tab bar (2026-12-23). The phone test's own tools — the ≡ plain-text
// view (M4) and its facts box and the "IE check" labels on an empty overlay (M5) — were
// removed on 2026-11-21; M3 (a delayed document request), M6 (forcing the overlay visible)
// and M4's ↻ Redraw button had gone on 2026-11-14. Two faults the screenshots of 2026-12-23
// showed — the outline over the footer, the card over M9's top bar — are fixed since, checked
// only in Chrome's emulation of RemNote's phone layout so far.
//
// Every change here:
//   - runs only in RemNote's phone and tablet apps (`isMobileApp`), so desktop and the
//     web app are untouched;
//   - can be switched off on its own in MOBILE_EXPERIMENTS;
//   - carries the tag MOBILE-EXPERIMENT.
// To switch them all off: set every flag in MOBILE_EXPERIMENTS to false. To remove the
// code: delete this file and components/MobileDocumentTree.tsx, then run `tsc` and remove
// what it flags — each flagged line belongs to a block marked MOBILE-EXPERIMENT (an import,
// a statement, a JSX element or a style spread; the tag is on its first line) — and repeat
// until `tsc` is back to its baseline and `grep -rn MOBILE-EXPERIMENT src/` finds nothing.

import type { PluginRem, RNPlugin } from '@remnote/plugin-sdk';
import { EXTRACT_EDITOR_FLOAT } from './consts';

export const MOBILE_EXPERIMENTS = {
  /**
   * M1 — the queue body's layout as inline styles. RemNote's stylesheet does not reach
   * the plugin's frame in the phone app (confirmed on the owner's iPhone, 2026-11-14),
   * and the queue widget ships no styles of its own, so the Tailwind classes this layout
   * depends on do nothing there. RemNote then places its overlay at the top of the frame,
   * over the breadcrumb, and sizes it from a layout that grows with the overlay. The
   * inline styles give the phone the desktop geometry.
   */
  inlineLayout: true,
  /**
   * M2 — a one-line footer on phones: "Document • Incremental Rem" and ✎ Edit. No
   * statistics pass (two or three bridge calls per descendant while RemNote is drawing
   * the document).
   */
  compactFooter: true,
  /**
   * M7 — a Document is drawn with RemNote's hierarchy tree (the SDK's
   * RemHierarchyEditorTree) under a title line the plugin draws, instead of RemNote's
   * document page, which throws for a Document on a phone. Anything that is not a
   * Document keeps the document page, as on desktop.
   */
  documentsAsTree: true,
  /**
   * M8 — RemNote's document page in the queue, cleaned up for a phone (2026-11-21, owner's
   * screenshots; "make the breadcrumbs follow how they look on desktop"): RemNote's phone page
   * header ("‹ 📁 Tag(s)", or ☰ and a breadcrumb) is hidden, so the plugin's own breadcrumb
   * shows, as on desktop; a tag's "3 Properties · 0 Templates · View Configuration" row may
   * wrap instead of being cut at the right edge; and RemNote's bottom tab bar, which that page
   * brings up, is hidden while it is in the queue — it covered the info bar.
   */
  queuePageCleanup: true,
  /**
   * M9 — a smaller queue top bar on phones (2026-11-21, owner: "the upper bar that shows cards
   * etc is too big"): RemNote's Beautiful-queue header from 68 to 54 px — its title row 48 →
   * 36 px with the action buttons at 36 px, its progress row 24 → 20 px — and the card counter
   * at 14 px instead of 16. Nothing is removed. Only the Beautiful queue's header, and only
   * where RemNote draws its phone layout (not a tablet's); its Compact queue is untouched.
   */
  compactTopBar: true,
};

/**
 * True in RemNote's phone apps — and in its tablet apps when their user agent carries
 * RemNote's own app token (RemNote's host code detects the app by that token too). Read
 * from the user agent so it is known before the first render; the plugin's
 * isMobileDeviceKey is set later, asynchronously. RemNote does not run its web app in a
 * phone browser, so a phone user agent means the app. iPad browsers are deliberately NOT
 * matched: they report a desktop Mac user agent and run RemNote's desktop web app, which
 * these experiments must leave alone (review, 2026-10-11).
 */
export const isMobileApp: boolean = (() => {
  try {
    const ua = navigator.userAgent || '';
    return /RemNote-(IOS|Android)\//i.test(ua) || /iPhone|iPod/.test(ua) || /Android.*Mobile/i.test(ua);
  } catch {
    return false;
  }
})();

/**
 * Development only: true runs the experiments in a desktop browser so they can be
 * exercised there. Must be false in anything that ships — a production build refuses to
 * run while it is true (webpack.config.js).
 */
const RUN_ON_DESKTOP_FOR_TESTING = false;

export const mobileExperiment = (name: keyof typeof MOBILE_EXPERIMENTS): boolean =>
  MOBILE_EXPERIMENTS[name] && (isMobileApp || RUN_ON_DESKTOP_FOR_TESTING);

// M7: RemNote opens a Rem that has one of these powerups as its source — an uploaded file
// (PDF), a video, a web link, an audio recording, a shared article or outline — and that
// page draws on a phone, also for a Document (checked for the PDF and the link in the
// phone layout, 2026-11-14). Such a Rem keeps RemNote's document page.
const LEARNING_SOURCE_POWERUPS = ['f', 'vi', 'b', 'au', 'ssa', 'sslo'];

/**
 * M7: which of RemNote's views can draw this Rem — its document page, or its outline of the
 * Rem's children for a plain Document, for which that page throws on a phone. Always the page
 * outside RemNote's phone and tablet apps. Asked by the queue's view (ExtractViewer) and, on
 * phones, by the ✎ Edit panel (extract_editor_float): a tablet's document page does draw a
 * Document, so the panel keeps it there.
 */
export async function remnoteViewFor(rem: PluginRem): Promise<'page' | 'tree'> {
  if (!mobileExperiment('documentsAsTree')) return 'page';
  try {
    const [isDocument, ...sources] = await Promise.all([
      rem.isDocument(),
      ...LEARNING_SOURCE_POWERUPS.map((code) => rem.hasPowerup(code)),
    ]);
    return isDocument && !sources.some(Boolean) ? 'tree' : 'page';
  } catch {
    return 'page'; // Unreadable: RemNote's document page, as before M7.
  }
}

/**
 * The class the queue's document view asks RemNote to put on its overlay. RemNote copies
 * a fake embed's `className` prop onto the overlay element it creates, which is the only
 * handle the plugin has on RemNote's side of the queue body.
 */
export const MOBILE_DOCVIEW_CLASS = 'ie-mobile-docview';
/** M7: the hierarchy tree's overlay carries this class as well. */
export const MOBILE_TREE_CLASS = 'ie-mobile-tree';

/**
 * The queue body's fixed sizes on a phone, in px: the padding around it (queue.tsx, M1) and its
 * one-line footer with its rule (ExtractViewer, M1 + M2). OVERLAY_EDGES_CSS below counts on both.
 */
export const MOBILE_QUEUE_PADDING = 8;
export const MOBILE_FOOTER_HEIGHT = 33;

const C = MOBILE_DOCVIEW_CLASS;

// An overlay RemNote is retiring (after a 🔄 swap, or when the item changes) keeps its
// inline pointer-events: all for about a second; without this, the first taps on the next
// overlay land on that invisible element and do nothing.
const RETIRING_OVERLAY_CSS = `.${C}:has(> .unmounted-div) { pointer-events: none !important; }`;

// M7: RemNote sizes the tree's overlay to the plugin's placeholder and lets what does not
// fit spill out of it; this makes the overlay scroll instead, and keeps the scroll from
// moving the queue page behind it. And the tree's first row — RemNote's empty "add a Rem at
// the top" row, 32 px — is hidden: it was the gap between the title and the outline.
const TREE_CSS = `
.${MOBILE_TREE_CLASS} { overflow-x: hidden !important; overflow-y: auto !important; overscroll-behavior: contain; }
.${MOBILE_TREE_CLASS} .rn-add-rem-button--top { display: none !important; }
`;

// M1 + M2: where RemNote's overlay ends — at the footer's rule and at the padding on the right,
// whatever size the plugin's frame last reported (2026-12-23, owner's iPhone screenshots: the
// outline ran over "Document • Incremental Rem" and ✎ Edit, down to the frame's bottom edge).
// The SDK measures the placeholder and sends RemNote a height in px. The queue item's frame gets
// shorter once the answer row under it has its info bar, and on the iPhone the outline kept the
// height measured before that; Chrome's emulation sends the new one every time, and looks the
// same as the phone when that message is held back. The overlay's box is the frame's, so its
// distance from the bottom is fixed: footer plus padding. `top` and `left` stay the SDK's. (The
// `clip-path` of 2026-11-21 clipped the overlay to its own box, which was the box too tall.)
const OVERLAY_EDGES_CSS = `
.${C} { height: auto !important; bottom: ${MOBILE_FOOTER_HEIGHT + MOBILE_QUEUE_PADDING}px !important; width: auto !important; right: ${MOBILE_QUEUE_PADDING}px !important; }
`;

// M8: RemNote's document page in the queue's overlay (every queue overlay carries the class
// ie-queue-docview, lib/queue_docview.ts). Selectors from RemNote 1.30: the phone page header
// is `.rn-page-header-mobile`, drawn `position: fixed` and pinned by the widget wrapper's
// transform to the top of the plugin's frame — over its breadcrumb row; the tag row is
// `[data-cy="tag-configure-options-collapse-button"]`, a flex row of `whitespace-nowrap`
// pieces; the tab bar is the `#below-toolbar-portal` child holding the "Go home" button.
// The ✎ Edit panel shows the same page and brings the tab bar up too, while the queue's own
// view is paused (2026-12-25: it covered the info bar).
const QUEUE_PAGE_CSS = `
.ie-queue-docview .rn-page-header-mobile { display: none !important; }
.ie-queue-docview [data-cy="tag-configure-options-collapse-button"] { flex-wrap: wrap !important; row-gap: 2px; }
body:has(.ie-queue-docview) #below-toolbar-portal > div:has(button[data-test="Go home"]),
body:has(iframe[src*="widgetName=${EXTRACT_EDITOR_FLOAT}"]) #below-toolbar-portal > div:has(button[data-test="Go home"]) { display: none !important; }
`;

// M9: RemNote's Beautiful-queue header on a phone (RemNote 1.30: a 68 px box holding
// `.queue-beautiful-chrome`, whose first row — 48 px — has the queue's name and
// `.queue-beautiful-chrome-actions`, 44 px buttons, and whose second row — 24 px, pulled up
// 4 px — has the progress bar and `.queue-beautiful-card-counter-phone__count`). `zoom` scales
// the action buttons' layout too, so the row really is narrower. An empty 44 px action slot
// (RemNote keeps one for a toolbar widget that the phone does not draw) is collapsed.
// The box takes the height of what it holds (2026-12-23, owner's iPhone screenshots: the card's
// top edge cut through the title row): in the iPhone app the status bar's area belongs to it, as
// padding, and `height: 54px` was less than that padding alone.
const PHONE = 'body.environment--phone'; // RemNote's own mark for its phone layout
const COMPACT_TOP_BAR_CSS = `
${PHONE} div:has(> .queue-beautiful-chrome) { height: auto !important; min-height: 0 !important; }
${PHONE} .queue-beautiful-chrome > :first-child { height: 36px !important; }
${PHONE} .queue-beautiful-chrome-actions { zoom: 0.82; }
${PHONE} .queue-beautiful-chrome-actions .grid.h-11.w-11:empty { display: none !important; }
${PHONE} .queue-beautiful-chrome > :nth-child(2) { height: 20px !important; margin-top: -2px !important; }
${PHONE} .queue-beautiful-card-counter-phone__count { font-size: 14px !important; line-height: 20px !important; }
`;

/** Registered by the index widget at startup; does nothing outside the phone app. */
export async function registerMobileExperimentCss(plugin: RNPlugin): Promise<void> {
  const parts: string[] = [];
  if (tagMobileDocumentOverlay()) parts.push(RETIRING_OVERLAY_CSS);
  if (mobileExperiment('documentsAsTree')) parts.push(TREE_CSS);
  if (tagMobileDocumentOverlay() && mobileExperiment('inlineLayout') && mobileExperiment('compactFooter')) parts.push(OVERLAY_EDGES_CSS);
  if (mobileExperiment('queuePageCleanup')) parts.push(QUEUE_PAGE_CSS);
  if (mobileExperiment('compactTopBar')) parts.push(COMPACT_TOP_BAR_CSS);
  if (parts.length > 0) await plugin.app.registerCSS('ie-mobile-docview', parts.join('\n'));
}

/** The queue's document view is tagged only when a rule above can use the tag. */
export const tagMobileDocumentOverlay = (): boolean => mobileExperiment('documentsAsTree');
