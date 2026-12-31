// widgets/dismissed_buttons.tsx
// FORK-ONLY (2026-12-31, owner request). The answer row for an item that was dismissed: components/DismissedItem.tsx. Without it
// RemNote draws its own "Show Answer". Registered for the Dismissed tag in lib/fork_gates.ts.
import { renderWidget, usePlugin, useRunAsync, WidgetLocation } from '@remnote/plugin-sdk';
import React from 'react';
import '../rn_theme_vars.css';
import { DismissedButtons } from '../components/DismissedItem';
import { withHoverTips } from '../components/HoverTipLayer';
import { keepBorderVariableUndefinedOffPhone, keepPageSeeThroughOnPhone } from '../lib/phone';
import { untilAnswered } from '../lib/track';

keepBorderVariableUndefinedOffPhone();
keepPageSeeThroughOnPhone();

function DismissedRow() {
  const plugin = usePlugin();
  const slot = useRunAsync(
    () => untilAnswered('the slot of a dismissed item', () => plugin.widget.getWidgetContext<WidgetLocation.FlashcardAnswerButtons>()),
    []
  );
  return slot?.remId ? <DismissedButtons remId={slot.remId} /> : null;
}

renderWidget(withHoverTips(DismissedRow));
