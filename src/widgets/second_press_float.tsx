// widgets/second_press_float.tsx
// FORK-ONLY (2026-12-27, owner request). The small card that says what a second Opt+X will do. When it comes and goes,
// and where it stands: lib/second_press.ts.
import { renderWidget, useTrackerPlugin } from '@remnote/plugin-sdk';
import React, { useEffect, useState } from 'react';
import '../rn_theme_vars.css';
import { useTransparentFrame } from '../components/useTransparentFrame';
import { secondPressKey } from '../lib/consts';
import type { SecondPressCard } from '../lib/second_press';

/** One line for most items. The outer width is the whole window's; in a narrow one the words wrap. */
const MAX_WIDTH = Math.min(560, Math.round((window.outerWidth || window.screen?.availWidth || 700) * 0.8));

function SecondPressFloat() {
  useTransparentFrame();
  const card = useTrackerPlugin((rp) => rp.storage.getSession<SecondPressCard | null>(secondPressKey), []);
  // Gone the moment a second press no longer counts; the index closes the frame a little later.
  const [, setOver] = useState(0);
  const until = card?.until ?? 0;
  useEffect(() => {
    if (until <= Date.now()) return;
    const timer = setTimeout(() => setOver(until), until - Date.now() + 10);
    return () => clearTimeout(timer);
  }, [until]);
  if (!card || Date.now() >= card.until) return null;
  return (
    // The room around it is for the shadow: RemNote clips what goes beyond the frame.
    <div style={{ width: 'max-content', padding: '6px 16px 18px' }}>
      <div
        role="alert"
        style={{
          boxSizing: 'border-box',
          maxWidth: MAX_WIDTH,
          padding: '8px 14px',
          fontSize: 14,
          lineHeight: '20px',
          color: 'var(--rn-clr-content-primary)',
          background: 'var(--rn-clr-background-primary)',
          border: '1px solid var(--rn-clr-border-primary)',
          borderLeft: '4px solid #F59E0B',
          borderRadius: 6,
          boxShadow: '0 4px 14px rgba(0, 0, 0, 0.25)',
        }}
      >
        {card.message.split(/(Opt\+X)/).map((part, i) => (part === 'Opt+X' ? <strong key={i}>{part}</strong> : part))}
      </div>
    </div>
  );
}

renderWidget(SecondPressFloat);
