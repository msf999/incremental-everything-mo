/**
 * FORK-ONLY (2026-12-31, the fourth review's J25): the Reschedule popup for a Rotation of a length with a half in it, at nine in
 * the morning: it proposes the day that Next gives (widgets/reschedule.tsx). Drawn for real (sdk_test_draw.ts).
 */
process.env.WIDGET = 'reschedule';
const Real = Date;
const nine = new Real();
nine.setHours(9, 0, 0, 0);
const shift = nine.getTime() - Real.now();
class AtNine extends Real {
  constructor(...a: any[]) { if (a.length === 0) super(Real.now() + shift); else super(...(a as [any])); }
  static now() { return Real.now() + shift; }
}
(globalThis as any).Date = AtNine;
import { dom, endsAfterwards, handlers, mount, settled, thePlugin } from './sdk_test_draw';
import { add, fillCache, incRem, nextDay } from './sdk_test_draw_kb';
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
const { getIncrementalRemFromRem, updateReviewRemData } = require('./incremental_rem') as typeof import('./incremental_rem');
const { calendarDaysUntil } = require('./calendar_days') as typeof import('./calendar_days');

describe('the Reschedule popup', () => {
  endsAfterwards();
  before(async () => {
    add({ _id: 'doc', text: ['A document'], isDoc: true });
    for (const id of ['A', 'B']) incRem(id, { parent: 'doc', rotation: '1.5 weeks' });
    handlers['widget.getWidgetContext'] = () => ({ contextData: { remId: 'A', context: 'editor' } });
    await mount('reschedule');
    await fillCache();
    await settled(400);
  });
  it('proposes for “1.5 weeks” the day that Next gives, as a whole number of days', async () => {
    const field = dom.window.document.querySelector('#interval-days') as HTMLInputElement;
    await updateReviewRemData(thePlugin(), (await getIncrementalRemFromRem(thePlugin(), await thePlugin().rem.findOne('B')))!);
    const [y, m, d] = nextDay('B')!.split('-').map(Number);
    assert.equal(field.value, String(calendarDaysUntil(new Date(y, m - 1, d).getTime())));
  });
});
