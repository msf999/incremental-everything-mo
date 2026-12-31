// lib/one_undo_step.ts
// FORK-ONLY (2026-12-30, found while the third review was checked, reproduced live).
//
// Every write of a plugin is an undo step of its own. A dismissal is four or five of them, so one Cmd+Z after it brought
// the Incremental tag back and left the Dismissed one on: a Rem with both tags, of which a later review or reschedule
// could be lost without a word. Inside `plugin.app.transaction` RemNote takes them for one step.
//
// What that call does NOT do (RemNote's web version, 30 December 2026), whatever the SDK says of it: it is no "all or
// nothing". An error thrown inside is never answered, so the call hangs for good, and what was written before it stays.
// Hence nothing is thrown inside it here, and the writes are carried out without it when RemNote does not take it up.
//
// For the hidden frame only (seen live, 2026-12-31): a step whose frame goes is never closed. From then on Cmd+Z passes over
// all that is done after it and takes back what was done before, until RemNote is loaded anew. For the same reason the step
// ends after a while although a call in it has not been answered.
//
// Undo steps are the writes to synced and local storage too, not to session storage. One that follows the step made here
// takes the first Cmd+Z, with nothing to see. So whatever belongs to it, lists and marks included, goes inside.

import type { RNPlugin } from '@remnote/plugin-sdk';

/** RemNote begins within a few milliseconds; after this long the writes no longer wait for it. */
const BEGINS_WITHIN_MS = 2000;
/** The writes of a dismissal take a tenth of a second. What takes longer than this goes on outside the step. */
const ENDS_WITHIN_MS = 10_000;

/** Carries out `writes`, once, as one undo step, and answers or throws what they do. */
export async function asOneUndoStep<T>(plugin: RNPlugin, writes: () => Promise<T>): Promise<T> {
  let running: Promise<{ value: T } | { error: unknown }> | undefined;
  const run = () =>
    (running ??= writes().then(
      (value) => ({ value }),
      (error: unknown) => ({ error })
    ));
  const ended = (async () => {
    await plugin.app.transaction(async () => {
      let over: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([run(), new Promise<void>((resolve) => (over = setTimeout(resolve, ENDS_WITHIN_MS)))]);
      clearTimeout(over);
    });
  })().catch(() => undefined); // refused: below, without it
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLate = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, BEGINS_WITHIN_MS);
  }).then(() => running); // begun by then: until it is done
  await Promise.race([ended, tooLate]);
  clearTimeout(timer);
  const done = await run();
  if ('error' in done) throw done.error;
  return done.value;
}
