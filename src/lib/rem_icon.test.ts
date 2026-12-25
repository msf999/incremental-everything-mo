/** FORK-ONLY (2026-12-25): the icon the queue's breadcrumb gives a Rem (rem_icon.ts). Run with upstream's tests. */
import './sdk_test_env';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { iconForRem } from './rem_icon';

const facts = (bulletIcon: string, isFolder = false) => ({ bulletIcon, isDocument: true, isFolder });
const picture = (name: string) => ({ kind: 'image', src: `https://www.remnote.com/offline_assets/emoji/${name}.svg` });

describe("a Rem's icon", () => {
  it('any emoji of the picker is drawn as it is: flags and keycaps too', () => {
    for (const text of ['😀', '🇦🇺', '1️⃣', '#️⃣', '©️', '🏴󠁧󠁢󠁥󠁮󠁧󠁿', '👨‍👩‍👧‍👦', '👩🏽‍❤️‍💋‍👨🏿']) {
      assert.deepEqual(iconForRem(facts(text), false), { kind: 'emoji', text });
    }
  });

  it("RemNote's own pictures: a folder is drawn full, a document as stored", () => {
    assert.deepEqual(iconForRem(facts('/offline_assets/emoji/folder-red.svg', true), false), picture('folder-red-filled'));
    assert.deepEqual(iconForRem(facts('/offline_assets/emoji/document-blue-light.svg'), true), picture('document-blue-light'));
  });

  it("without an icon of its own: RemNote's folder picture, its document icon, or none", () => {
    assert.deepEqual(iconForRem(facts('', true), false), picture('folder-placeholder-filled'));
    assert.deepEqual(iconForRem(facts('', true), true), picture('folder-placeholder-dark-filled'));
    assert.deepEqual(iconForRem(facts(''), false), { kind: 'document' });
    assert.equal(iconForRem({ bulletIcon: '', isDocument: false, isFolder: false }, false), null);
  });

  it('a value that is no icon is left out', () => {
    assert.deepEqual(iconForRem(facts('some text'), false), { kind: 'document' });
  });
});
