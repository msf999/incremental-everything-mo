// lib/history_slot.ts
// FORK-ONLY (2026-12-28, the second review of 1.0.321).
//
// A history is one text in a slot of the Rem (Incremental or Dismissed), read, added to and written back whole. So a
// reading that RemNote answers with nothing, once, was "no reviews", and the next write put one entry in the place of
// all of them. Nobody has seen it do that (about 4,000 readings on 2026-12-28, at start-up and right after writes too),
// but a priority does come back empty at times (incremental_rem/index.ts, prioritySource). Nothing is asked for once more.
import { PluginRem } from '@remnote/plugin-sdk';
import { sleep } from './utils';

const ASK_AGAIN_MS = 100;

/** The text in a history slot, trimmed; '' when there is none. */
export async function readHistoryText(rem: PluginRem, powerup: string, slot: string): Promise<string> {
  const read = async () => String((await rem.getPowerupProperty(powerup, slot)) ?? '').trim();
  const text = await read();
  if (text) return text;
  await sleep(ASK_AGAIN_MS);
  return read();
}
