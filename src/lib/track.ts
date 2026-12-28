// lib/track.ts
// FORK-ONLY (2026-12-28, the second review of 1.0.321, each case reproduced live with one refused call).
//
// `plugin.track` and `useTrackerPlugin` run a body again whenever something it read has changed. Three things
// about them (SDK 0.0.46, read there) decide what one call refused by RemNote does to a tracker:
//   1. A body that throws is never run again: the mark that a run is under way stays up.
//   2. What a run depends on is noted only when RemNote has ANSWERED the call, and after the run the listeners of
//      everything not asked for in it are taken away. So a body that CATCHES the refusal of the very read it waits
//      for ends well, depends on nothing, and is never woken again either.
//   3. Runs come one after the other; a change during a run makes the body run once more when it ends.
// So neither a `throw` nor a `catch` will do: the body has to be run again until its calls are answered.

import { RNPlugin } from '@remnote/plugin-sdk';

const FIRST_WAIT_MS = 250;
const LONGEST_WAIT_MS = 5000;

/**
 * Runs `body` until none of its calls is refused, with a longer pause each time, and answers what it answered; with
 * `tries`, at most that often, and then it throws what the last one threw. For the body of a `useTrackerPlugin` or
 * `useRunAsync` whose item must not stay empty, too. The body is run from its start: it may only read, or what it
 * writes must bear being written twice. `failed` puts right what it left half done.
 */
export async function untilAnswered<T>(
  what: string,
  body: () => Promise<T>,
  { tries = Infinity, failed }: { tries?: number; failed?: () => void } = {}
): Promise<T> {
  for (let wait = FIRST_WAIT_MS, left = tries; ; wait = Math.min(wait * 2, LONGEST_WAIT_MS)) {
    try {
      return await body();
    } catch (error) {
      failed?.();
      if (--left <= 0) throw error;
      console.error(`[track] ${what} failed; again in ${wait} ms`, error);
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}

/** `plugin.track` for a body that must outlive a refused call. */
export function trackAgain(
  plugin: RNPlugin,
  what: string,
  body: (rp: RNPlugin) => Promise<void>,
  failed?: () => void
): void {
  plugin.track((rp) => untilAnswered(what, () => body(rp), { failed }));
}

/**
 * A place in session storage where a popup leaves ONE job before it closes. The job is taken out at once, also
 * while the one before it is still being carried out: a third job used to be written over the second, which was then
 * lost without a word. `run` does the jobs one after the other and says itself what went wrong.
 */
export function trackJobs<J>(plugin: RNPlugin, what: string, key: string, run: (job: J) => Promise<void>): void {
  let turn: Promise<void> = Promise.resolve();
  trackAgain(plugin, what, async (rp) => {
    const job = await rp.storage.getSession<J | null>(key);
    if (!job) return;
    await plugin.storage.setSession(key, null);
    turn = turn.then(() => run(job)).catch((error) => console.error(`[track] ${what} failed`, error));
  });
}
