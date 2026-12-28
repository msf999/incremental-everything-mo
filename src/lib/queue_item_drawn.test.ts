/**
 * FORK-ONLY (2026-12-28): the item's place in the queue, drawn for real (sdk_test_draw.ts), after one call that RemNote
 * refused, and the breadcrumb of an item offline (widgets/queue.tsx, components/QueueBreadcrumb.tsx).
 */
process.env.WIDGET = 'queue';
import { dom, endsAfterwards, mount, refuse, session, settled } from './sdk_test_draw';
import { add, ctx, drawn, incRem } from './sdk_test_draw_kb';
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { currentIncRemKey } from './consts';

// Widths, which jsdom does not have: 8 px a letter, and a breadcrumb row of 420 px.
const widths = (name: 'clientWidth' | 'scrollWidth', of: (el: any) => number) =>
  Object.defineProperty(dom.window.HTMLElement.prototype, name, { get(this: any) { return of(this); } });
widths('clientWidth', (el) => (el.className === 'ie-crumbs' ? 420 : 0));
widths('scrollWidth', (el) => (el.className === 'ie-crumb-label' ? 8 * el.textContent.length : 0));

let plugin: any;
/** The crumbs as they are seen: a picture, RemNote's page sign, a name; or nothing at all. */
const crumbs = () =>
  [...dom.window.document.querySelectorAll('.ie-crumb')].map((c: any) => {
    const label = c.querySelector('.ie-crumb-label');
    return [c.querySelector('img') ? '[picture]' : '', c.querySelector('svg') ? '[page]' : '', label.style.display === 'none' ? '' : label.textContent]
      .filter(Boolean).join(' ') || 'nothing';
  });

describe('an item in the queue', () => {
  endsAfterwards();
  before(async () => {
    process.on('unhandledRejection', () => undefined); // a browser goes on
    const folder = (picture?: string) => ({ powerups: ['o'], isDoc: true, props: { 'o/f': ['true'], ...(picture ? { 'o/b': [picture] } : {}) } });
    add({ _id: 'f1', text: ['Computational materials science'], ...folder() });
    add({ _id: 'f2', text: ['Nitride semiconductors'], parent: 'f1', ...folder('/offline_assets/emoji/folder-red.svg') });
    add({ _id: 'f3', text: ['Zinc tin nitride'], parent: 'f2', ...folder() });
    add({ _id: 'd', text: ['Defects'], parent: 'f3', powerups: ['o'], isDoc: true });
    for (const id of ['A', 'B']) incRem(id, { text: [`item ${id}`], parent: 'd' });
    ctx.remId = 'A';
    let n = 0;
    refuse('rem.findOne', () => ++n === 2); // the read of the item itself
    plugin = await mount('queue');
    await settled(700);
  });

  it('is drawn although RemNote refused one read of it, and the queue’s keys know it', () => {
    assert.deepEqual([drawn(), session.get(currentIncRemKey)], [['DocumentViewer:A'], 'A']);
  });

  it('and so is the one that Another puts there', async () => {
    await plugin.storage.setSession('queue-slot-swap', { slots: { s1: 'B' } });
    await settled(500);
    assert.deepEqual([drawn(), session.get(currentIncRemKey)], [['DocumentViewer:B'], 'B']);
  });

  it('keeps the names in its breadcrumb when the pictures of the folders do not load', async () => {
    assert.deepEqual(crumbs().slice(0, 3), ['[picture]', '[picture]', '[picture]'], 'too long for the row: folded to their pictures');
    for (const img of [...dom.window.document.querySelectorAll('.ie-crumb img')]) img.dispatchEvent(new (dom.window as any).Event('error'));
    await settled(200);
    assert.deepEqual(crumbs().slice(0, 3), ['Computational materials science', 'Nitride semiconductors', 'Zinc tin nitride']);
  });
});
