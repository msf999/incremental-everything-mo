/**
 * FORK-ONLY (2026-12-28): the Rems Table, drawn for real (sdk_test_draw.ts): what a change on a row saves, what it
 * shows and says when RemNote refuses it, and the list it is drawn from (components/IncRemProperties.tsx,
 * components/IncRemTable.tsx, widgets/inc_rem_main_view.tsx). The list of one document (widgets/inc_rem_list.tsx) is the
 * same table: rems_table_list.test.ts runs this file on it.
 */
import { button, calls, click, dom, endsAfterwards, mount, net, press, refuse, session, settled, sleep, synced, thePlugin, type } from './sdk_test_draw';
import { add, cached, dayId, fillCache, history, incRem, kb, nextDay, prop } from './sdk_test_draw_kb';
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  allIncrementalRemKey, failedReviewJobsKey, firstAddedSlotCode, nextRepDateSlotCode, noticesKey, powerupCode, prioritySlotCode, rotationSlotCode,
} from './consts';
const { updateIncrementalRemCache } = require('./incremental_rem/cache') as typeof import('./incremental_rem/cache');
const { getIncrementalRemFromRem } = require('./incremental_rem') as typeof import('./incremental_rem');
const { getNextSpacingDateForRem } = require('./scheduler') as typeof import('./scheduler');

const DAY = 86_400_000;
const doc = dom.window.document;
const inDays = (n: number) => dayId(Date.now() + n * DAY).slice(4);
/** The row of a Rem, by its name. */
const row = (name: string): Element => {
  let el = [...doc.querySelectorAll('button[title^="Rotation"], button[title^="No Rotation"]')].find((b) => {
    let up: Element | null = b;
    while (up && !up.querySelector('[title="Click to edit priority"]')) up = up.parentElement;
    return up?.textContent?.includes(name);
  }) as Element | null | undefined;
  while (el && !el.querySelector('[title="Click to edit priority"]')) el = el.parentElement;
  assert.ok(el, `no row for ${name}`);
  return el!;
};
const inRow = (name: string, title: RegExp): any => [...row(name).querySelectorAll('button')].find((b: any) => title.test(b.title));
const priorityOf = (name: string): any => row(name).querySelector('[title="Click to edit priority"]');
const NEXT = /Next review: |Due since: /;
/** The field that is open. */
const field = () => doc.activeElement as HTMLInputElement;
const said = () => (session.get(noticesKey) ?? []).map((n: any) => n.message);
const pickNext = async (name: string, days: number) => {
  await click(inRow(name, NEXT));
  await type(field(), inDays(days));
  await press(field(), 'Enter');
  await settled();
};
const pickPriority = async (name: string, value: string) => {
  await click(priorityOf(name));
  await type(field(), value);
  await press(field(), 'Enter');
  await settled();
};
const refused = (id: string, slot: string) => (a: any) => a.powerupSlot === slot && (a.remId ?? a._id) === id;
/** A new Incremental Rem, on the plugin's list as well: the table loads it. */
const more = async (id: string, o: Parameters<typeof incRem>[1]) => {
  incRem(id, { parent: 'doc', ...o });
  await updateIncrementalRemCache(thePlugin(), (await getIncrementalRemFromRem(thePlugin(), await thePlugin().rem.findOne(id)))!);
  await settled();
};

describe(`the table of Incremental Rems (${process.env.VIEW ?? 'inc_rem_main_view'})`, () => {
  endsAfterwards();
  before(async () => {
    synced.set('randomness_kb1', 0); // Sort for Review in the strict order of priority
    add({ _id: 'doc', text: ['A document'], isDoc: true });
    const now = Date.now();
    incRem('phone', { parent: 'doc', text: ['From the phone'], priority: 10, dueIn: 3 });
    incRem('rhythm', {
      parent: 'doc', text: ['On sixty days'], priority: 11, dueIn: 40,
      history: [{ date: now - 60 * DAY, scheduled: now - 60 * DAY, interval: 40 }, { date: now - 20 * DAY, scheduled: now - 20 * DAY, interval: 60, nextRepMs: now + 40 * DAY }],
    });
    incRem('date', { parent: 'doc', text: ['Date refused'], priority: 12, dueIn: 3 });
    incRem('prio', { parent: 'doc', text: ['Priority refused'], priority: 13, dueIn: 3 });
    incRem('gone', { parent: 'doc', text: ['Dismissed elsewhere'], priority: 14, dueIn: 3 });
    incRem('rot', { parent: 'doc', text: ['Rotation saved'], priority: 15, dueIn: 3, rotation: 'weekdays' });
    incRem('slow', { parent: 'doc', text: ['Slow to save'], priority: 16, dueIn: 3, rotation: 'weekdays' });
    incRem('typed', { parent: 'doc', text: ['Typed meanwhile'], priority: 17, dueIn: 3, rotation: 'monthly' });
    for (const n of [0, 1, 2, 7]) incRem(`ago${n}`, { parent: 'doc', text: [`added ${n} ago`], priority: 60 + n, dueIn: 5, added: n });
    await mount(process.env.VIEW ?? 'inc_rem_main_view');
    await fillCache();
    require('../register/tracker').registerIncrementalRemTracker(thePlugin());
    await settled(400);
  });

  it('a next date leaves the priority alone that was set on another device', async () => {
    kb.get('phone')!.props![`${powerupCode}/${prioritySlotCode}`] = ['40']; // synced: the list here still says 10
    await pickNext('From the phone', 10);
    assert.deepEqual([nextDay('phone'), prop('phone', prioritySlotCode), history('phone').slice(-1)[0].priority], [inDays(10), ['40'], 40]);
  });

  it('a next date is moved once: the intervals go on from the one the Rem was on', async () => {
    const next = async () => (await getNextSpacingDateForRem(thePlugin(), 'rhythm', false, { kind: 'multiplier', factor: 1.5 }))!.newInterval;
    const before = await next();
    await pickNext('On sixty days', 0);
    assert.deepEqual([nextDay('rhythm'), before, await next()], [inDays(0), 90, 90]);
  });

  it('a next date that could not be saved goes off the row again, is said, and can be picked once more', async () => {
    const allow = refuse('rem.setPowerupProperty', refused('date', nextRepDateSlotCode));
    const was = inRow('Date refused', NEXT).textContent;
    await pickNext('Date refused', 10);
    assert.deepEqual([inRow('Date refused', NEXT).textContent, said().slice(-1)], [was, ['The new date of "Date refused" could not be saved.']]);
    allow();
    await pickNext('Date refused', 10);
    assert.deepEqual([inRow('Date refused', NEXT).textContent, nextDay('date')], ['in 10 days', inDays(10)]);
  });

  it('a next date stays on the row when only an older one of that Rem has failed (2026-12-30)', async () => {
    await more('again', { text: ['Picked again'], priority: 19, dueIn: 3 });
    net.slow['rem.setPowerupProperty'] = 1200; // its job is under way
    await pickNext('Picked again', 10);
    await thePlugin().storage.setSession(failedReviewJobsKey, [{ id: 'the job before it', remId: 'again' }]);
    await sleep(200);
    assert.equal(inRow('Picked again', NEXT).textContent, 'in 10 days');
    delete net.slow['rem.setPowerupProperty'];
    await sleep(1300);
    await settled();
    assert.equal(nextDay('again'), inDays(10));
  });

  it('a Rotation and a First Added that could not be saved are said in a notice, which stays (2026-12-30)', async () => {
    const allow = [refuse('rem.setPowerupProperty', refused('prio', rotationSlotCode)), refuse('rem.setPowerupProperty', refused('prio', firstAddedSlotCode))];
    await click(inRow('Priority refused', /^No Rotation/));
    await type(field(), 'every 5 days');
    await press(field(), 'Enter');
    await settled();
    const rotation = said().slice(-1)[0];
    await press(field(), 'Escape');
    await click(inRow('Priority refused', /^First Added/));
    await type(field(), inDays(-7));
    await press(field(), 'Enter');
    await settled();
    const firstAdded = said().slice(-1)[0];
    await press(field(), 'Escape');
    allow.forEach((again) => again());
    assert.deepEqual([rotation, firstAdded], ['The Rotation could not be saved.', 'First Added could not be saved.']);
  });

  it('a priority that could not be saved is said, and the row keeps the old one, at the next load too', async () => {
    const allow = refuse('rem.setPowerupProperty', refused('prio', prioritySlotCode));
    await pickPriority('Priority refused', '44');
    allow();
    assert.match(said().slice(-1)[0], /new priority could not be saved/);
    await updateIncrementalRemCache(thePlugin(), { remId: 'typed', nextRepDate: cached('typed').nextRepDate + DAY });
    await settled();
    assert.equal(priorityOf('Priority refused').textContent, 'P13');
  });

  it('a priority changed on the row of a Rem dismissed on another device does not make it incremental again', async () => {
    const rem = kb.get('gone')!;
    rem.powerups = [];
    rem.props = {};
    await pickPriority('Dismissed elsewhere', '5');
    assert.deepEqual([rem.powerups, rem.props], [[], {}]);
    assert.match(said().slice(-1)[0], /not incremental any more/);
  });

  it('a Rotation is saved also when only the plugin’s list could not be written', async () => {
    const allow = refuse('storage.setSession', (a) => a.key === allIncrementalRemKey);
    await click(inRow('Rotation saved', /^Rotation/));
    await type(field(), 'every 5 days');
    await press(field(), 'Enter');
    await settled();
    allow();
    assert.deepEqual([prop('rot', rotationSlotCode), calls.filter((c) => /toast/.test(c.method) && /could not be saved/.test(JSON.stringify(c.args)))], [['every 5 days'], []]);
    assert.match(inRow('Rotation saved', /^Rotation/).textContent!, /every 5 days/);
  });

  it('a slow save closes its own editor, not the one opened since', async () => {
    net.slow['rem.setPowerupProperty'] = 600;
    await click(inRow('Slow to save', /^Rotation/));
    await type(field(), 'every 2 weeks on monday');
    await press(field(), 'Enter');
    await click(inRow('Typed meanwhile', /^Rotation/));
    await type(field(), 'every 3 weeks on tu');
    await sleep(1000);
    delete net.slow['rem.setPowerupProperty'];
    assert.deepEqual([prop('slow', rotationSlotCode), field()?.value], [['every 2 weeks on monday'], 'every 3 weeks on tu']);
    await press(field(), 'Escape');
  });

  it('a change that comes while the list is being loaded is shown', async () => {
    net.slow['rem.getParentRem'] = 60; // as long as with 1,650 of them
    void updateIncrementalRemCache(thePlugin(), { remId: 'typed', rotation: '6 days' }); // the table loads its list …
    await sleep(100);
    await updateIncrementalRemCache(thePlugin(), { remId: 'phone', priority: 33 }); // … and another list comes
    await settled(500, 20_000);
    delete net.slow['rem.getParentRem'];
    assert.equal(priorityOf('From the phone').textContent, 'P33');
  });

  it('a First Added that RemNote did not give is neither called empty nor written over, and comes when it is asked again', async () => {
    const allow = refuse('rem.getPowerupPropertyAsRichText', refused('unread', firstAddedSlotCode));
    await more('unread', { text: ['Unread'], priority: 18, dueIn: 3, added: 400 });
    assert.match(inRow('Unread', /^First Added/).title, /not been read yet/);
    await click(inRow('Unread', /^First Added/));
    assert.equal(button(/^Save Save First Added/)!.disabled, true);
    await press(field(), 'Enter');
    await settled();
    assert.equal(prop('unread', firstAddedSlotCode)![0]._id, dayId(Date.now() - 400 * DAY));
    allow();
    await sleep(3500); // asked again after 1, 2, 3 … seconds
    assert.match(inRow('Unread', /^First Added/).title, /^First Added: .*Click to change it/);
    await click(button(/✕ Close \(Escape\)/));
  });

  it('“N days ago” in a date filter is that day', async () => {
    const box = [...doc.querySelectorAll('span')].find((e) => e.textContent === 'Added')!.parentElement!;
    const shown = async (op: string, n: string) => {
      const select = box.querySelector('select') as HTMLSelectElement;
      Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, 'value')!.set!.call(select, op);
      select.dispatchEvent(new (dom.window as any).Event('change', { bubbles: true }));
      await type(box.querySelector('input[type=text]'), n);
      await sleep(60);
      return ['ago0', 'ago1', 'ago2', 'ago7'].filter((id) => [...doc.querySelectorAll('span, a, div')].some((e) => e.textContent === kb.get(id)!.text[0]));
    };
    assert.deepEqual(await shown('is', '0'), ['ago0']);
    assert.deepEqual(await shown('is', '1'), ['ago1']);
    assert.deepEqual(await shown('on-or-after', '2'), ['ago0', 'ago1', 'ago2']);
    assert.deepEqual(await shown('before', '2'), ['ago7']);
    await shown('is', '');
  });

  it('Sort for Review follows a priority that is changed in the table', async () => {
    for (const [id, p] of [['due1', 21], ['due2', 22], ['due3', 23]] as const) await more(id, { text: [id], priority: p, dueIn: -1 });
    const select = [...doc.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'queueOrder'))!;
    Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, 'value')!.set!.call(select, 'queueOrder');
    select.dispatchEvent(new (dom.window as any).Event('change', { bubbles: true }));
    await sleep(60);
    const order = () => [...doc.querySelectorAll('[title="Click to edit priority"]')].map((b) => b.textContent).filter((p) => /^P2[123]$|^P2$/.test(p!));
    assert.deepEqual(order(), ['P21', 'P22', 'P23']);
    await pickPriority('due3', '2');
    assert.deepEqual(order(), ['P2', 'P21', 'P22']);
  });
});
