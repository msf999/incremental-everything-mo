// components/buttons/AnswerIcons.tsx
// FORK-ONLY. The icons of the queue's answer rows: on a phone each button shows its icon
// alone (2026-11-14, owner: "on mobile use icons instead of writing what each button does"),
// on a computer its icon with its word (2026-11-21, owner: "Add the mobile icons to web as
// well so they become familiar"). Called PhoneIcons.tsx until then. Like upstream's
// ActionIcons.tsx — which supplies Dismiss, New Tab, Reschedule and the Options panel's
// icons — they are stroke icons that take `currentColor`, so each follows its button's
// colour in both themes. Paths adapted from Lucide (ISC licence).

import React from 'react';

export {
  BookmarkIcon,
  DismissIcon,
  HelpIcon,
  LinkIcon,
  LocateIcon,
  NewTabIcon,
  NoteIcon,
  PriorityIcon,
  RescheduleIcon,
  ReviewInEditorIcon,
} from './ActionIcons';

function StrokeIcon({ size = 20, children }: { size?: number; children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      style={{ display: 'block', flexShrink: 0 }}
    >
      {children}
    </svg>
  );
}

/** Arrow left: Previous. */
export const PreviousIcon = ({ size }: { size?: number }) => (
  <StrokeIcon size={size}>
    <path d="M19 12H5" />
    <path d="m12 19-7-7 7-7" />
  </StrokeIcon>
);

/** Arrow right: Next. */
export const NextIcon = ({ size }: { size?: number }) => (
  <StrokeIcon size={size}>
    <path d="M5 12h14" />
    <path d="m12 5 7 7-7 7" />
  </StrokeIcon>
);

/** An arrow turning back: bring it back (components/DismissedItem.tsx). */
export const UndoIcon = ({ size }: { size?: number }) => (
  <StrokeIcon size={size}>
    <path d="M9 14 4 9l5-5" />
    <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
  </StrokeIcon>
);

/** A page of text: Open — the Rem, here in RemNote. (↗, NewTabIcon, is a new tab, as upstream's New Tab.) */
export const OpenIcon = ({ size }: { size?: number }) => (
  <StrokeIcon size={size}>
    <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
    <path d="M14 2v4a2 2 0 0 0 2 2h4" />
    <path d="M10 9H8" />
    <path d="M16 13H8" />
    <path d="M16 17H8" />
  </StrokeIcon>
);

/** Two arrows going round: Another item (it was the 🔄 emoji). */
export const AnotherIcon = ({ size }: { size?: number }) => (
  <StrokeIcon size={size}>
    <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
    <path d="M21 3v5h-5" />
    <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
    <path d="M8 16H3v5" />
  </StrokeIcon>
);

/** A gear: the Options panel (it was the ⚙️ emoji). */
export const OptionsIcon = ({ size }: { size?: number }) => (
  <StrokeIcon size={size}>
    <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
    <circle cx="12" cy="12" r="3" />
  </StrokeIcon>
);

/** Skip forward (a triangle running into a bar): Skip. */
export const SkipIcon = ({ size }: { size?: number }) => (
  <StrokeIcon size={size}>
    <polygon points="5 4 15 12 5 20 5 4" />
    <line x1="19" x2="19" y1="5" y2="19" />
  </StrokeIcon>
);
