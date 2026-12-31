// lib/property_row.ts
// FORK-ONLY (2026-12-31).

import type { PluginRem } from '@remnote/plugin-sdk';

/**
 * Whether a Rem is a property row of the Rem above it: its text is the property, one reference, and its back the value, which
 * may be empty. Told from the Rem in hand, without a call: the listener for changed Rems asks it for every line typed under an
 * Incremental Rem. A line that is nothing but one reference looks the same, and costs a look at its parent.
 */
export function isPropertyRow(rem: PluginRem): boolean {
  const key = rem.text?.length === 1 ? (rem.text[0] as { i?: string; _id?: string }) : undefined;
  return key?.i === 'q' && !!key._id;
}
