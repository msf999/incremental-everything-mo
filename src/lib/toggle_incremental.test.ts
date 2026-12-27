/** FORK-ONLY (2026-12-23): Opt+X in the queue — what it asks for a second press (toggle_incremental.ts). */
import './sdk_test_fakes';
import { after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { powerupCode } from './consts';

const sdk = require('@remnote/plugin-sdk');
sdk.SelectionType = { ...sdk.SelectionType, Text: 'Text', Rem: 'Rem' };
sdk.BuiltInPowerupCodes = { ...sdk.BuiltInPowerupCodes, UploadedFile: 'f' };
const replace = (module: string, name: string, value: unknown) =>
  Object.defineProperty(require(module), name, { value, configurable: true, writable: true });

/** What is on screen: a flashcard of `card`, or our item `item`. */
let card: string | undefined;
let item: string | undefined;
let incremental: Set<string>;
/** The box RemNote reports around what is selected on the page. */
let box: { width: number } | undefined;
replace('./queue_target', 'resolveQueueCommandTarget', async () => ({
  remId: card ?? item,
  currentCardRemId: card,
  incRemTurnRemId: item,
  isActiveIncRemTurn: !!item,
  isTargetingQueueContext: true,
}));
replace('./queue_text_selection', 'wordsSelectedInQueue', async () => undefined);
replace('./incremental_rem', 'getIncrementalRemFromRem', async () => ({ nextRepDate: 0 }));
replace('./pdfUtils', 'safeRemTextToString', async (_p: unknown, text: string[]) => text.join(''));
const { resolveTogglePlan } = require('./toggle_incremental') as typeof import('./toggle_incremental');
const { askForSecondPress, endSecondPress } = require('./second_press') as typeof import('./second_press');

const plugin = {
  window: {
    getURL: async () => '/flashcards/doc',
    openFloatingWidget: async () => 'card', isFloatingWidgetOpen: async () => true, closeFloatingWidget: async () => undefined,
  },
  app: { registerCSS: async () => undefined },
  event: { addListener: () => undefined },
  storage: { setSession: async () => undefined },
  queue: { getCurrentQueueScreenType: async () => 1 },
  editor: { getSelection: async () => undefined, getCaretPosition: async () => box },
  rem: {
    findOne: async (id: string) => ({ _id: id, text: [id], hasPowerup: async (code: string) => code === powerupCode && incremental.has(id) }),
  },
} as any;
/** As the command does it (register/commands.ts; run for real in queue_commands.test.ts). */
const press = async () => {
  const plan = await resolveTogglePlan(plugin);
  if (plan.kind === 'ask') askForSecondPress(plugin, plan.key, plan.message);
  else endSecondPress();
  return plan.kind === 'none' || plan.kind === 'ask' ? plan.message : plan.kind;
};
const ASKS_TO_MAKE = 'Words selected on a flashcard cannot be extracted. Press Opt+X again to make its whole Rem incremental.';

describe('Opt+X on a flashcard', () => {
  after(endSecondPress); // its clock would keep this process waiting
  const realNow = Date.now;
  let clock = 0;
  beforeEach(async () => {
    card = 'a card';
    item = undefined;
    incremental = new Set();
    box = undefined;
    clock += 60_000; // nothing is left waiting from the test before
    Date.now = () => realNow() + clock;
  });

  it('makes its Rem incremental at once', async () => {
    assert.equal(await press(), 'make');
  });

  it('with words selected on it says they cannot be extracted, and does it on a second press', async () => {
    box = { width: 46 };
    assert.equal(await press(), ASKS_TO_MAKE);
    assert.equal(await press(), 'make');
    assert.equal(await press(), ASKS_TO_MAKE);
    clock += 7000;
    assert.equal(await press(), ASKS_TO_MAKE);
  });

  it('a cursor without words is no selection', async () => {
    box = { width: 0 };
    assert.equal(await press(), 'make');
  });

  it('asks before it dismisses an Incremental one, and mentions the words', async () => {
    incremental.add('a card');
    assert.equal(await press(), 'Press Opt+X again to dismiss "a card".');
    assert.equal(await press(), 'dismissQueueTarget');
    box = { width: 46 };
    assert.equal(await press(), 'Press Opt+X again to dismiss "a card". Words selected on a flashcard cannot be extracted.');
  });

  it('a press meant for one thing does not confirm another', async () => {
    box = { width: 46 };
    assert.equal(await press(), ASKS_TO_MAKE);
    incremental.add('a card');
    assert.match(await press(), /^Press Opt\+X again to dismiss/);
    card = 'another card';
    assert.equal(await press(), ASKS_TO_MAKE);
  });

  it('leaves our own item to its own rules', async () => {
    [card, item] = [undefined, 'an item'];
    incremental.add('an item');
    box = { width: 46 };
    assert.equal(await press(), 'Press Opt+X again to dismiss "an item".');
  });
});
