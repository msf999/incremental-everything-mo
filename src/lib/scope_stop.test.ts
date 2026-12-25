/**
 * A document's scope is built only for as long as somebody waits for it (scope_helpers.ts).
 * Fork-only; run with upstream's tests.
 */
import './sdk_test_env';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildComprehensiveScope } from './scope_helpers';

function bigDocument(lines: number) {
  let asked = 0;
  const none = async () => [];
  const ask = async () => {
    asked++;
    await new Promise((r) => setTimeout(r, 1));
    return [];
  };
  const rem = (id: string): any => ({
    _id: id,
    getSources: ask,
    taggedRem: none,
    remsBeingReferenced: none,
    remsReferencingThis: none,
    getDescendants: async () => (id === 'doc' ? Array.from({ length: lines }, (_, i) => rem(`line-${i}`)) : []),
    allRemInDocumentOrPortal: none,
    allRemInFolderQueue: none,
  });
  const plugin: any = {
    rem: { findOne: async (id: string) => rem(id) },
    powerup: { getPowerupByCode: async () => undefined, getPowerupSlotByCode: async () => undefined },
  };
  return { plugin, asked: () => asked };
}

describe('the scope of a document', () => {
  it('holds every line when nothing stops it', async () => {
    const doc = bigDocument(2000);
    assert.equal((await buildComprehensiveScope(doc.plugin, 'doc')).size, 2001);
    assert.equal(doc.asked(), 2001);
  });

  it('asks for nothing more once its queue has been left', async () => {
    const doc = bigDocument(2000);
    let askedWhenLeft = -1;
    const left = () => {
      if (askedWhenLeft < 0 && doc.asked() >= 100) askedWhenLeft = doc.asked();
      return askedWhenLeft >= 0;
    };
    await buildComprehensiveScope(doc.plugin, 'doc', left);
    assert.ok(askedWhenLeft >= 100, 'the build had begun');
    assert.ok(doc.asked() - askedWhenLeft < 100, `asked ${doc.asked() - askedWhenLeft} more Rems after that`);
  });
});
