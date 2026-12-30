/**
 * FORK-ONLY (2026-12-30): which day the Reschedule popup proposes, drawn for real (widgets/reschedule.tsx), and what a day
 * picked once leaves of a Rotation that skips weeks: each way there is to pick one, and the review after it (rhythmDate).
 */
process.env.WIDGET = 'reschedule';
import { dom, endsAfterwards, handlers, mount, settled, text, thePlugin } from './sdk_test_draw';
import { add, dayId, fillCache, history, incRem, nextDay } from './sdk_test_draw_kb';
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
const { nextByRotation } = require('./rotation') as typeof import('./rotation');
const { runReviewJob, newReviewJobId } = require('./incremental_rem/review_jobs') as typeof import('./incremental_rem/review_jobs');
const { getIncrementalRemFromRem, handleNextRepetitionManualOffset, rescheduleWithoutReview, updateReviewRemData } =
  require('./incremental_rem') as typeof import('./incremental_rem');

const ROTATION = 'first weekend of the month';
const at = (inDays: number) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + inDays).getTime(); };
/** Days to the Monday after next. The items here are due then, so the Monday before it is in a week between. */
const MONDAY = ((8 - new Date().getDay()) % 7 || 7) + 7;
const item = async (id: string) => (await getIncrementalRemFromRem(thePlugin(), await thePlugin().rem.findOne(id)))!;
const inTable = async (id: string, intervalDays: number) =>
  void (await runReviewJob(thePlugin(), {
    id: newReviewJobId(id), kind: 'reschedule', remId: id, intervalDays, keepsInterval: true, context: 'editor', reviewTimeSeconds: null, confirmedAt: Date.now(),
  } as any, new Map()));

describe('the Reschedule popup', () => {
  endsAfterwards();
  before(async () => {
    add({ _id: 'doc', text: ['A document'], isDoc: true });
    incRem('A', { parent: 'doc', text: ['Item A'], rotation: ROTATION });
    handlers['widget.getWidgetContext'] = () => ({ contextData: { remId: 'A', context: 'editor' } });
    await mount('reschedule');
    await fillCache();
    await settled(400);
  });

  it('proposes the day the Rotation gives, as Next does', () => {
    const days = nextByRotation({ rotation: ROTATION, nextRepDate: Date.now() }, undefined)!.days;
    const field = dom.window.document.querySelector('#interval-days') as HTMLInputElement;
    assert.equal(field?.value, String(days), text());
  });

  for (const [how, pick] of [
    ['not moved', async () => undefined],
    ['pulled forward in the Rems Table', (id: string) => inTable(id, 0)],
    ['moved there twice', async (id: string) => { await inTable(id, 3); await inTable(id, 0); }],
    ['picked at a review', async (id: string) => void (await handleNextRepetitionManualOffset(thePlugin(), await item(id), 0, { advanceQueue: false }))],
    ['skipped to another day', async (id: string) => rescheduleWithoutReview(thePlugin(), await item(id), 0)],
    ['skipped twice', async (id: string) => { for (const n of [2, 0]) await rescheduleWithoutReview(thePlugin(), await item(id), n); }],
  ] as [string, (id: string) => Promise<void>][])
    it(`“every 2 weeks on monday” keeps its Mondays: ${how}`, async () => {
      incRem(how, {
        parent: 'doc', dueIn: MONDAY, rotation: 'every 2 weeks on monday',
        history: [{ date: at(MONDAY - 14), scheduled: at(MONDAY - 14), interval: 14, nextRepMs: at(MONDAY) }],
      });
      const before = history(how).length;
      await pick(how);
      if (how !== 'not moved') assert.equal(nextDay(how), dayId(at(0)).slice(4), 'due today');
      if (/skipped/.test(how)) assert.equal(history(how).length, before, 'a Skip is no entry');
      await updateReviewRemData(thePlugin(), await item(how));
      assert.equal(nextDay(how), dayId(at(MONDAY)).slice(4));
    });
});
