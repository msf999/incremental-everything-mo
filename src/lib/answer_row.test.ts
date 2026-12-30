/**
 * FORK-ONLY (2026-12-28): the answer row under an Incremental Rem, drawn for real (sdk_test_draw.ts): what its buttons
 * leave behind when RemNote refuses a call, and what they say (widgets/answer_buttons.tsx, incremental_rem/index.ts).
 */
process.env.WIDGET = 'answer_buttons';
import { button, calls, click, dom, endsAfterwards, fire, mount, net, press, refuse, session, settled, sleep, tabs, text, type } from './sdk_test_draw';
import { ctx, fillCache, history, incRem, kb, nextDay, dayId } from './sdk_test_draw_kb';
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { allIncrementalRemKey, currentIncRemKey, nextRepDateSlotCode, noticesKey, pendingReviewJobQueueKey, powerupCode, repHistorySlotCode } from './consts';

const DAY = 86_400_000;
let plugin: any;
/** Another's side of it: the slot now shows this Rem, and the row acts on it. */
const show = async (id: string) => {
  session.set(noticesKey, []);
  await plugin.storage.setSession('queue-slot-swap', { slots: { s1: id } });
  await settled();
};
const said = () => (session.get(noticesKey) ?? []).map((n: any) => `${n.title}: ${n.message}`);
const movedOn = (from: number) => calls.slice(from).filter((c) => c.method === 'queue.removeCurrentCardFromQueue').length;
/** RemNote says of every Rem that it has changed, and the row reads its item again. */
const changed = async (id: string) => {
  void fire('rem.changed', id, { remId: id });
  await settled(400);
};

describe('the answer row', () => {
  endsAfterwards();
  before(async () => {
    process.on('unhandledRejection', () => undefined); // a browser goes on
    for (const id of ['first', 'dismiss', 'kept', 'list', 'stays', 'noted', 'picker', 'weeks', 'months']) incRem(id, { text: [`item ${id}`] });
    incRem('article', { text: ['An article https://example.org/article (OpenLink)'] });
    incRem('essay', { text: ['An essay https://example.org/essay (OpenLink)'] });
    incRem('note', { text: ['An ordinary note'] });
    ctx.remId = 'first';
    // One read is refused while the row is being set up.
    let left = 1;
    const allow = refuse('rem.getPowerupPropertyAsRichText', () => left-- > 0);
    plugin = await mount('answer_buttons');
    await settled(700);
    allow();
    await fillCache();
    await settled();
  });

  it('comes up although RemNote refused one read of its item', () => {
    assert.match(text(), /Previous.*Next.*Open.*Another/);
  });

  it('Dismiss: handed to the hidden frame before the queue moves on, and nothing of it is written here', async () => {
    // (2026-12-30) This frame goes with the queue: closed a moment after the press, it left the item with both tags, due.
    await show('dismiss');
    const from = calls.length;
    await click(button(/Dismiss/));
    await settled(400);
    const [job] = session.get(pendingReviewJobQueueKey);
    assert.deepEqual([job.kind, job.remId, typeof job.rep.reviewTimeSeconds], ['dismiss', 'dismiss', 'number']);
    const since = calls.slice(from);
    const handedOver = since.findIndex((c) => c.method === 'storage.setSession' && c.args.key === pendingReviewJobQueueKey);
    const moved = since.findIndex((c) => c.method === 'queue.removeCurrentCardFromQueue');
    assert.ok(handedOver >= 0 && moved > handedOver, `handed over ${handedOver}, moved on ${moved}`);
    assert.deepEqual([since.filter((c) => /^rem\.(add|remove|set)/.test(c.method)), movedOn(from), said()], [[], 1, []]);
  });

  it('Dismiss: a job that RemNote does not take leaves the item where it is, and that is said', async () => {
    await show('kept');
    session.set(pendingReviewJobQueueKey, null);
    const allow = refuse('storage.setSession', (a) => a.key === pendingReviewJobQueueKey);
    const from = calls.length;
    await click(button(/Dismiss/));
    await sleep(900); // it is tried three times
    await settled(400);
    allow();
    assert.deepEqual([kb.get('kept')!.powerups, history('kept').length, movedOn(from), said().length], [[powerupCode], 1, 0, 1]);
  });

  it('Next: a review is not called “not saved” because the plugin’s list could not be written', async () => {
    await show('list');
    const allow = refuse('storage.setSession', (a) => a.key === allIncrementalRemKey);
    const from = calls.length;
    await click(button(/^Next/));
    await settled(1000); // the list is tried three times
    allow();
    assert.deepEqual([history('list').length, movedOn(from), said()], [2, 1, []]);
  });

  it('Next: when the queue does not move on, it says that the review is saved', async () => {
    await show('stays');
    const allow = refuse('queue.removeCurrentCardFromQueue');
    await click(button(/^Next/));
    await settled(500);
    allow();
    assert.equal(history('stays').length, 2);
    assert.match(said()[0], /^Saved: .*did not move on/);
    await changed('stays');
    assert.match(text(), /Already reviewed/);
  });

  it('the picker says what it will save, also while its field is empty, and the year when it is another one', async () => {
    await show('picker');
    await click(button(/Reschedule: pick a date/));
    const field = dom.window.document.querySelector('input[type=number]') as HTMLInputElement;
    for (const typed of ['', '-5']) {
      await type(field, typed);
      assert.match(text(), /Next in 1 day.*Open, next in 1 day.*Skip to 1 day/, `typed “${typed}”`);
    }
    await type(field, '14');
    await click(button(/^Months/));
    assert.match(text(), new RegExp(`, ${new Date(new Date().getFullYear(), new Date().getMonth() + 14, 1).getFullYear()} \\(`));
    await type(field, '3');
    await click(button(/^Days/));
    await press(field, 'Enter');
    await settled(500);
    assert.equal(nextDay('picker'), dayId(Date.now() + 3 * DAY).slice(4));
  });

  for (const [id, unit, date] of [
    ['weeks', 'week', () => new Date(Date.now() + 7 * DAY)],
    ['months', 'month', () => { const d = new Date(); d.setMonth(d.getMonth() + 1); return d; }],
  ] as const)
    it(`… in ${unit}s too (2026-12-30: it said “1 ${unit}” and saved tomorrow)`, async () => {
      await show(id);
      await click(button(/Reschedule: pick a date/));
      const field = dom.window.document.querySelector('input[type=number]') as HTMLInputElement;
      await click(button(new RegExp(`^${unit}s`, 'i')));
      await type(field, '');
      assert.match(text(), new RegExp(`Next in 1 ${unit}`));
      await press(field, 'Enter');
      await settled(500);
      assert.equal(nextDay(id), dayId(date().getTime()).slice(4));
    });

  it('the note field is not offered where nothing would save the note: on an item reviewed elsewhere (2026-12-30)', async () => {
    await show('noted');
    const field = () => dom.window.document.querySelector('input[placeholder^="Observation"]') as HTMLInputElement | null;
    await click(button(/^Options|Options: priority/));
    await click(button(/Review Note/));
    await type(field(), 'half a thought');
    const all = history('noted');
    kb.get('noted')!.props![`${powerupCode}/${repHistorySlotCode}`] = [JSON.stringify([...all, { date: Date.now(), scheduled: Date.now(), interval: 5, nextRepMs: Date.now() + 5 * DAY }])];
    kb.get('noted')!.props![`${powerupCode}/${nextRepDateSlotCode}`] = [{ i: 'q', _id: dayId(Date.now() + 5 * DAY) }];
    await changed('noted');
    assert.match(text(), /Already reviewed/);
    assert.equal(!!field(), false); // the element itself in a message takes all the memory there is
  });

  it('Another: Open can be pressed again once it knows the links of the new item (2026-12-30)', async () => {
    await show('note');
    net.latency = 100; // the links take RemNote several calls more than the item itself
    await click(button(/^Another/));
    let request: any;
    for (let i = 0; i < 400 && !(request = session.get('queue-swap-request'))?.nonce; i++) await sleep(5);
    void plugin.storage.setSession('queue-slot-swap', { nonce: request.nonce, showRemId: 'essay', slots: { s1: 'essay' }, aside: ['note'] });
    void plugin.storage.setSession(currentIncRemKey, 'essay'); // the queue widget draws it
    for (let i = 0; i < 600 && !button(/^Open/)!.disabled; i++) await sleep(5);
    for (let i = 0; i < 1000 && button(/^Open/)!.disabled; i++) await sleep(2);
    const from = calls.length;
    await click(button(/^Open/));
    net.latency = 2;
    await settled(600);
    assert.deepEqual([tabs.opened, calls.slice(from).filter((c) => c.method === 'window.openRem').length], [['https://example.org/essay'], 0]);
    tabs.opened.length = 0;
  });

  it('Open right after Another does not open the link of the item set aside', async () => {
    await show('article');
    assert.match(button(/^Open/)!.title, /link\(s\)/);
    net.latency = 40;
    void plugin.storage.setSession('queue-slot-swap', { slots: { s1: 'note' } });
    // The row acts on the note as soon as it has read it; what the article's links were is known a while longer.
    let from = calls.length;
    for (let i = 0; i < 600 && !calls.slice(from).some((c) => c.method === 'rem.hasPowerup' && c.args.remId === 'note' && c.args.powerupCode !== powerupCode); i++) await sleep(5);
    await sleep(5);
    assert.doesNotMatch(button(/^Open/)!.title, /link\(s\) in new tab/);
    from = calls.length;
    await click(button(/^Open/));
    net.latency = 2;
    await settled(600);
    assert.deepEqual([tabs.opened, history('article').length], [[], 1]);
  });
});
