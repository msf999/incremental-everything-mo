/**
 * FORK-ONLY (2026-12-28): the answer row under an Incremental Rem, drawn for real (sdk_test_draw.ts): what its buttons
 * leave behind when RemNote refuses a call, and what they say (widgets/answer_buttons.tsx, incremental_rem/index.ts).
 */
process.env.WIDGET = 'answer_buttons';
import { button, calls, click, dom, endsAfterwards, fire, mount, net, press, refuse, session, settled, sleep, tabs, text, type } from './sdk_test_draw';
import { cached, ctx, fillCache, history, incRem, kb, nextDay, prop, dayId } from './sdk_test_draw_kb';
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { allIncrementalRemKey, dismissedHistorySlotCode, dismissedPowerupCode, noticesKey, powerupCode, queueDismissalKey } from './consts';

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
    for (const id of ['first', 'dismiss', 'kept', 'list', 'stays', 'picker']) incRem(id, { text: [`item ${id}`] });
    incRem('article', { text: ['An article https://example.org/article (OpenLink)'] });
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

  it('Dismiss: a tag that RemNote does not take off is said, and the item is on the plugin’s list again', async () => {
    // The row goes with the item, so the hidden frame looks after it; here, by hand.
    const { finishQueueDismissal } = require('./incremental_rem/review_jobs');
    const lookedAfter = () => finishQueueDismissal(plugin, session.get(queueDismissalKey));
    await show('dismiss');
    const allow = refuse('rem.removePowerup', (a) => a.powerupCode === powerupCode);
    await click(button(/Dismiss/));
    await settled(400);
    assert.deepEqual([kb.get('dismiss')!.powerups, !!cached('dismiss')], [[powerupCode, dismissedPowerupCode], false]);
    await lookedAfter();
    allow();
    assert.deepEqual(said(), ['Not saved: “item dismiss” could not be dismissed: it is still incremental, and comes back.']);
    assert.ok(cached('dismiss'));
    // Pressed again, the sitting is kept once; a tag refused only then is off a second later, and nothing is said.
    session.set(noticesKey, []);
    let left = 1;
    const allowAgain = refuse('rem.removePowerup', (a) => a.powerupCode === powerupCode && left-- > 0);
    await click(button(/Dismiss/));
    await settled(400);
    await lookedAfter();
    allowAgain();
    const kinds = JSON.parse(prop('dismiss', dismissedHistorySlotCode, dismissedPowerupCode)![0]).map((h: any) => h.eventType ?? 'rep');
    assert.deepEqual([kb.get('dismiss')!.powerups, kinds, said(), !!cached('dismiss')], [[dismissedPowerupCode], ['rep', 'rep', 'dismissed'], [], false]);
    // An ordinary one: made incremental again right after it, the item keeps its tag.
    kb.get('dismiss')!.powerups = [powerupCode];
    await lookedAfter();
    assert.deepEqual(kb.get('dismiss')!.powerups, [powerupCode]);
  });

  it('Dismiss: a history that RemNote does not take leaves the item as it was', async () => {
    await show('kept');
    const allow = refuse('rem.setPowerupProperty', (a) => a.powerupCode === dismissedPowerupCode);
    const from = calls.length;
    await click(button(/Dismiss/));
    await settled(400);
    allow();
    assert.deepEqual([kb.get('kept')!.powerups, history('kept').length, movedOn(from), said().length], [[powerupCode], 1, 0, 1]);
  });

  it('Next: a review is not called “not saved” because the plugin’s list could not be written', async () => {
    await show('list');
    const allow = refuse('storage.setSession', (a) => a.key === allIncrementalRemKey);
    const from = calls.length;
    await click(button(/^Next/));
    await settled(500);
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
