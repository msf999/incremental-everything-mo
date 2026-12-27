// components/useTransparentFrame.ts
// FORK-ONLY. For a widget that draws a chip or a card and wants the page to show around it.
import { useEffect } from 'react';

/**
 * The page is see-through (b01355e sync; upstream's useTransparentFrame for its own badge,
 * widgets/queue_toolbar_priority.tsx). Left alone, the priority chip's frame showed as a white box on
 * the Beautiful queue's chrome in RemNote's light theme (seen live, 2026-11-21): the frame's canvas,
 * which a browser paints opaque when the page's colour scheme differs from its iframe
 * element's. Both sides are pinned to `light` — this page here, the iframe element by
 * TOOLBAR_FRAME_CSS (register/widgets.ts) for the chip and by SECOND_PRESS_CSS (lib/second_press.ts)
 * for the card. What the widget draws sets its own colours.
 */
export function useTransparentFrame() {
  useEffect(() => {
    const style = document.createElement('style');
    style.textContent =
      'html { color-scheme: light !important; } html, body { background: transparent !important; margin: 0; }';
    document.head.appendChild(style);
    return () => style.remove();
  }, []);
}
