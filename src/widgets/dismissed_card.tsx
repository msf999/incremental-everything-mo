// widgets/dismissed_card.tsx
// FORK-ONLY (2026-12-31, owner request). The body of the queue's card for an item that was dismissed: components/DismissedItem.tsx.
// Registered for the Dismissed tag in lib/fork_gates.ts.
import { renderWidget, usePlugin, useRunAsync, WidgetLocation } from '@remnote/plugin-sdk';
import React from 'react';
import '../rn_theme_vars.css';
import { DismissedNotice } from '../components/DismissedItem';
import { withHoverTips } from '../components/HoverTipLayer';
import { keepPageSeeThroughOnPhone } from '../lib/phone';
import { untilAnswered } from '../lib/track';

keepPageSeeThroughOnPhone();

function DismissedCard() {
  const plugin = usePlugin();
  const slot = useRunAsync(
    () => untilAnswered('the slot of a dismissed item', () => plugin.widget.getWidgetContext<WidgetLocation.Flashcard>()),
    []
  );
  return slot?.remId ? <DismissedNotice remId={slot.remId} /> : null;
}

renderWidget(withHoverTips(DismissedCard));
