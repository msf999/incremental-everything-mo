// FORK-ONLY (2026-12-25, MOBILE-EXPERIMENT M7): which of RemNote's views draws a Rem in the queue and in
// the ✎ Edit panel. On a phone RemNote's document page throws for a plain Document (an empty panel).
import './sdk_test_env';
import test from 'node:test';
import assert from 'node:assert/strict';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 RemNote-IOS/1.30.2';
const IPAD = 'Mozilla/5.0 (iPad; CPU OS 18_5 like Mac OS X) AppleWebKit/605.1.15 RemNote-IOS/1.30.2';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36';

/** The module reads the user agent once, when it loads. */
function loadAs(userAgent: string) {
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent }, configurable: true, writable: true });
  for (const name of ['./mobile_experiments', './phone']) delete require.cache[require.resolve(name)];
  return {
    ...(require('./mobile_experiments') as typeof import('./mobile_experiments')),
    ...(require('./phone') as typeof import('./phone')),
  };
}

const rem = (isDocument: boolean, powerups: string[] = [], calls: string[] = []) =>
  ({
    isDocument: async () => (calls.push('isDocument'), isDocument),
    hasPowerup: async (code: string) => (calls.push(code), powerups.includes(code)),
  } as any);

test('on a computer it is always the page, and RemNote is asked nothing', async () => {
  const { remnoteViewFor } = loadAs(MAC);
  const calls: string[] = [];
  assert.equal(await remnoteViewFor(rem(true, [], calls)), 'page');
  assert.deepEqual(calls, []);
});

test('in the phone app a plain Document is drawn as its outline, anything else as the page', async () => {
  const { remnoteViewFor } = loadAs(IPHONE);
  assert.equal(await remnoteViewFor(rem(true)), 'tree');
  assert.equal(await remnoteViewFor(rem(false)), 'page');
  // A PDF, a video, a web link …: RemNote's page draws these, also when they are Documents.
  for (const code of ['f', 'vi', 'b', 'au', 'ssa', 'sslo']) {
    assert.equal(await remnoteViewFor(rem(true, [code])), 'page', code);
  }
});

test('a Rem that cannot be read gets the page', async () => {
  const { remnoteViewFor } = loadAs(IPHONE);
  const broken = { isDocument: async () => Promise.reject(new Error('gone')), hasPowerup: async () => false } as any;
  assert.equal(await remnoteViewFor(broken), 'page');
});

test('a tablet counts as the app for the queue view, but not as a phone: its ✎ Edit panel keeps the page', async () => {
  const tablet = loadAs(IPAD);
  assert.equal(await tablet.remnoteViewFor(rem(true)), 'tree');
  assert.equal(tablet.isPhone, false);
  assert.equal(loadAs(IPHONE).isPhone, true);
});
