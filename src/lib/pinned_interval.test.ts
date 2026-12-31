/**
 * FORK-ONLY (2026-12-31, the fourth review's J42): a Skip to another day pins the interval an old entry without one stands for, and
 * a session added with its date left alone is no such entry. The Multiplier then goes on from the item's own 30 days.
 */
process.env.WIDGET = 'reschedule';
import { endsAfterwards, handlers, mount, thePlugin } from './sdk_test_draw';
import { add, history, incRem } from './sdk_test_draw_kb';
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
const { getIncrementalRemFromRem, rescheduleWithoutReview, updateReviewRemData } = require('./incremental_rem') as typeof import('./incremental_rem');
const { addExternalSessionRep } = require('./history_edit') as typeof import('./history_edit');

const DAY = 86_400_000;
const item = async (id: string) => (await getIncrementalRemFromRem(thePlugin(), await thePlugin().rem.findOne(id)))!;
const reviewed = async (id: string, session: boolean, skip: boolean) => {
  const on = Date.now() - 27 * DAY;
  incRem(id, { parent: 'doc', dueIn: 3, history: [{ date: on, scheduled: on, interval: 30, nextRepMs: Date.now() + 3 * DAY }] });
  if (session) assert.deepEqual(await addExternalSessionRep(thePlugin(), id, { date: Date.now() - DAY, reviewTimeSeconds: 600 }), { ok: true, rescheduled: false });
  if (skip) await rescheduleWithoutReview(thePlugin(), await item(id), 0);
  await updateReviewRemData(thePlugin(), await item(id));
  return history(id).slice(-1)[0].interval;
};

describe('the next interval of an item on 30 days, by the Multiplier', () => {
  endsAfterwards();
  before(async () => {
    add({ _id: 'doc', text: ['d'], isDoc: true });
    handlers['widget.getWidgetContext'] = () => ({ contextData: { remId: 'none', context: 'editor' } });
    await mount('reschedule');
  });
  for (const [what, session, skip] of [['after a session', true, false], ['after a Skip', false, true], ['after a session and a Skip', true, true]] as const)
    it(what, async () => assert.equal(await reviewed(what, session, skip), 45));
});
