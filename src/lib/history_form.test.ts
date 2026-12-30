/**
 * FORK-ONLY (2026-12-30): the form of the Repetition History popup, drawn for real (sdk_test_draw.ts): what a corrected entry
 * changes, and which next date an added session proposes (widgets/repetition_history.tsx).
 */
process.env.WIDGET = 'repetition_history';
import { button, click, dom, endsAfterwards, handlers, mount, settled, sleep, text, type } from './sdk_test_draw';
import { add, dayId, fillCache, history, incRem, nextDay } from './sdk_test_draw_kb';
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
const { nextByRotation } = require('./rotation') as typeof import('./rotation');

const DAY = 86_400_000;
const ROTATION = 'first weekend of the month';
const doc = dom.window.document;
const at = new Date(Date.now() - 9 * DAY);
at.setHours(10, 5, 42, 0);
const numbers = () => [...doc.querySelectorAll('input[type=number]')] as HTMLInputElement[]; // hours, minutes
const note = async (value: string) => {
  const area = doc.querySelector('textarea')!;
  Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value')!.set!.call(area, value);
  area.dispatchEvent(new (dom.window as any).Event('input', { bubbles: true }));
  await sleep(30);
};
const save = async () => {
  await click([...doc.querySelectorAll('button')].filter((b) => /save|record session|add/i.test(b.textContent!)).pop());
  await settled();
};

describe('the form of the Repetition History', () => {
  endsAfterwards();
  before(async () => {
    add({ _id: 'doc', text: ['A document'], isDoc: true });
    incRem('A', {
      parent: 'doc', text: ['Item A'], priority: 10, dueIn: 1, rotation: ROTATION,
      history: [{ date: at.getTime(), scheduled: at.getTime(), interval: 10, reviewTimeSeconds: 20 }],
    });
    handlers['widget.getWidgetContext'] = () => ({ contextData: { remId: 'A' }, remId: 'A' });
    await mount('repetition_history');
    await fillCache();
    await settled(400);
  });

  it('a corrected note changes the note, and neither the time of a short review nor the seconds of its moment', async () => {
    await click(button(/Edit this record/));
    await note('page 12');
    await save();
    const [entry] = history('A');
    assert.deepEqual([entry.notes, entry.reviewTimeSeconds, entry.date], ['page 12', 20, at.getTime()]);
  });

  it('a corrected time is the new time', async () => {
    await click(button(/Edit this record/));
    await type(numbers()[1], '3');
    await save();
    const [entry] = history('A');
    assert.deepEqual([entry.notes, entry.reviewTimeSeconds, entry.date], ['page 12', 180, at.getTime()]);
  });

  it('a session proposes the day the Rotation gives, as Next does', async () => {
    const expected = dayId(nextByRotation({ rotation: ROTATION, nextRepDate: Date.now() + DAY }, undefined)!.date).slice(4);
    await click(button(/Add session|Record/));
    await settled();
    await type(numbers()[1], '7');
    const proposed = ([...doc.querySelectorAll('input[type=date]')] as HTMLInputElement[]).map((d) => d.value)[1];
    assert.deepEqual([proposed, /by its Rotation/.test(text())], [expected, true]);
    await save();
    assert.equal(nextDay('A'), expected);
  });
});
