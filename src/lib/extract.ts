// "Make Incremental (Extract)" core logic.
//
// Lives in lib/ so commands.ts can stay slim. Two registered commands consume
// this function: `incremental-everything` (Opt+X) and `extract-with-priority`
// (Opt+Shift+X). It uses getEffectiveSelection() so it works equally well from
// keyboard shortcuts (live selection) and the Cmd+/ Omnibar (cached selection).

import {
  PluginRem,
  ReactRNPlugin,
  ReaderSelection,
  RemSelection,
  RICH_TEXT_FORMATTING,
  RichTextInterface,
  SelectionType,
  TextSelection,
} from '@remnote/plugin-sdk';
import { currentIncRemKey, powerupCode } from './consts'; // FORK (2026-12-28): powerupCode
import { isQueuePage } from './queue_url'; // FORK (2026-12-28)
import { sayNotSaved } from './notice'; // FORK (2026-12-28)
import { whatItIs } from './queue_text_selection'; // FORK (2026-12-31)
import { endOperationSuppression } from './operation_suppression'; // FORK (2026-12-28)
import { initIncrementalRem } from '../register/powerups';
import {
  REMOVE_PARENT_POWERUP_CODE,
  REMOVE_FROM_QUEUE_POWERUP_CODE,
} from '../register/queue_display_powerups';
import { getEffectiveSelection } from './editor_selection';
import { collectSourcePins } from './source_pins';
import { confirmNoDuplicateSource } from './duplicate_source';

export const createExtract = async (
  plugin: ReactRNPlugin,
  options?: {
    skipInitialCascade?: boolean;
    /**
     * FORK (2026-10-10): act on exactly this selection instead of resolving one.
     * The Opt+X toggle (lib/toggle_incremental.ts) decides from a selection and
     * must act on the same one. Resolving again here could pick the 30-s selection
     * cache, or redirect to the queue item: on a flashcard turn that made the
     * PREVIOUS item's child incremental instead of the card's rem (reproduced live).
     * Copied, because an empty text range is rewritten in place below.
     */
    selection?: RemSelection | TextSelection | ReaderSelection;
  }
): Promise<PluginRem | PluginRem[] | undefined> => {
  let selection = options?.selection
    ? { ...options.selection }
    : await getEffectiveSelection(plugin);
  const url = await plugin.window.getURL();

  if (!options?.selection && isQueuePage(url)) { // FORK (2026-12-28): Learn New is a queue too (lib/queue_url.ts)
    const currentQueueItem = await plugin.queue.getCurrentCard();
    let isTargetingQueueContext = false;

    if (!selection || !selection.type) {
      isTargetingQueueContext = true;
    } else if (currentQueueItem) {
      if (
        selection.type === SelectionType.Rem &&
        selection.remIds.includes(currentQueueItem.remId)
      ) {
        isTargetingQueueContext = true;
      } else if (
        selection.type === SelectionType.Text &&
        selection.remId === currentQueueItem.remId &&
        selection.range.start === selection.range.end
      ) {
        isTargetingQueueContext = true;
      }
    } else {
      const currentIncRemId = await plugin.storage.getSession<string>(
        currentIncRemKey
      );
      if (currentIncRemId) {
        if (
          selection.type === SelectionType.Rem &&
          selection.remIds.includes(currentIncRemId)
        ) {
          isTargetingQueueContext = true;
        } else if (
          selection.type === SelectionType.Text &&
          selection.remId === currentIncRemId &&
          selection.range.start === selection.range.end
        ) {
          isTargetingQueueContext = true;
        }
      }
    }

    if (isTargetingQueueContext) {
      let targetRemId = currentQueueItem?.remId;
      if (!targetRemId) {
        targetRemId =
          (await plugin.storage.getSession<string>(currentIncRemKey)) ||
          undefined;
      }

      if (targetRemId) {
        selection = {
          type: SelectionType.Rem,
          remIds: [targetRemId],
        } as any;
      }
    }
  }

  if (!selection) {
    // No live selection, no getSelectedRem, no fresh cache. Happens when the
    // editor still has a focused Rem but DOM focus moved elsewhere — a click on
    // an audio/video player's controls, a floating widget (the review timer),
    // another plugin iframe — and the cursor was never placed back. Opt+P
    // already falls back to the focused Rem (resolvePriorityTargets); without
    // the same fallback here Opt+X did nothing at all, without a word.
    //
    // Also the PDF case: getSelection() is undefined while focus is inside the
    // PDF iframe, and plugin.reader.addHighlight() returns null there (it needs
    // a pending highlight that only the PDFHighlightToolbar flow provides), so
    // a shortcut cannot create a PDF highlight. The toast below names the Rem
    // the fallback picked, so a press in a PDF that lands on the last focused
    // editor Rem is visible rather than silent.
    const focused = await plugin.focus.getFocusedRem();
    if (!focused) {
      console.log('[Extract] Nothing selected and no focused Rem — nothing to make incremental.');
      await plugin.app.toast('Nothing to make incremental: click into a Rem or select one first.');
      return;
    }
    console.log(`[Extract] No selection; using the focused Rem ${focused._id}`);
    selection = { type: SelectionType.Rem, remIds: [focused._id] } as any;
    const name = (await plugin.richText.toString(focused.text ?? []).catch(() => '')).trim();
    void plugin.app.toast(`Making the focused Rem incremental: ${name.slice(0, 60) || focused._id}`);
  }

  if (
    selection.type === SelectionType.Text &&
    selection.range.start === selection.range.end
  ) {
    // Fallback empty text selections to Rem selection behavior
    (selection as any).type = SelectionType.Rem;
    (selection as any).remIds = [selection.remId];
  }

  // Extract within extract
  if (selection.type === SelectionType.Text) {
    // 1. Fetch the Rem
    const rem = await plugin.rem.findOne(selection.remId);
    if (!rem) return;

    // 2. Extract selected text
    const extractRem = await plugin.rem.createRem();
    if (!extractRem) return;
    // FORK (2026-12-28): a call refused while it is being made takes the half-made Rem away and is said. It was left
    // behind, outside every document, and nothing told that there was no extract.
    const orUndo = (step: Promise<unknown>) =>
      step.catch(async (error) => {
        await extractRem.remove().catch(() => undefined);
        await sayNotSaved(plugin, 'The extract could not be made. Please try again.', error);
        throw error;
      });

    // Carry every reference pin the parent holds to an original reading source
    // (PDF/web highlight), so the bridge back to the source survives each level
    // of sub-extraction. Both sections are scanned: a pin can live on the back
    // of a card just as well as on its front. See lib/source_pins.ts for why
    // the criterion is keyed on the built-in highlight powerups.
    const sourcePins = await collectSourcePins(plugin, [rem.text, rem.backText]);

    const newText: any[] = [
      ...selection.richText,
      { i: 'q', _id: rem._id, pin: true },
    ];

    for (const sourcePin of sourcePins) {
      newText.push(' ', sourcePin);
    }

    await orUndo(extractRem.setText(newText));
    await orUndo(extractRem.setParent(rem));

    // 3. Hide the source rem from queue display when this extract is reviewed.
    //
    // Preferred path: tag the PARENT (source rem) with Remove from Queue. This
    // survives extract relocation cleanly — if the user later deletes the
    // parent and lets extracts stand on their own, the powerup goes with the
    // parent and the standalone extracts behave normally.
    //
    // Fallback path: if Remove from Queue isn't registered (neither our
    // Hide-in-Queue integration nor the standalone plugin is active), tag the
    // EXTRACT itself with Remove Parent (always registered). This works but
    // has a relocation caveat: if the extract is later moved under a new
    // parent, that new parent will be hidden too — the user must remove the
    // powerup manually in that case.
    //
    // Detecting via getPowerupByCode (rather than our integration setting
    // alone) ensures users with only the standalone plugin still hit the
    // preferred path.
    //
    // FORK (2026-10-10): getPowerupByCode does NOT return undefined for a code that
    // no active plugin registers — it THROWS "Cannot find powerup removeFromQueue".
    // With Hide-in-Queue off (this fork's default) and no standalone Hide in Queue
    // plugin, that aborted every text extract right here: the extract rem existed,
    // but it was never made incremental and the source was never highlighted or
    // pinned (found live 2026-10-10). A throw now means "not registered", so the
    // intended fallback — Remove Parent, registered unconditionally — runs.
    let rfqPowerup: unknown = null;
    try {
      rfqPowerup = await plugin.powerup.getPowerupByCode(REMOVE_FROM_QUEUE_POWERUP_CODE);
    } catch {
      rfqPowerup = null;
    }
    if (rfqPowerup) {
      await orUndo(rem.addPowerup(REMOVE_FROM_QUEUE_POWERUP_CODE));
    } else {
      await orUndo(extractRem.addPowerup(REMOVE_PARENT_POWERUP_CODE));
    }

    // Make Incremental
    // Pass the explicit parent since the SDK cache may not yet reflect
    // `extractRem.setParent(rem)`
    try {
      await initIncrementalRem(plugin, extractRem, {
        explicitParentId: rem._id,
        skipInitialCascade: options?.skipInitialCascade,
      });
    } catch {
      // FORK (2026-12-26): it has said so. The next try makes a new extract, so the half-made one goes.
      await extractRem.remove().catch(() => undefined);
      return undefined;
    }
    // 4. Locate and Modify
    const r_start = Math.min(selection.range.start, selection.range.end);

    // FORK (2026-12-26): the line as it is NOW. Making the extract takes about a second, and what was typed
    // in the line meanwhile was overwritten with the line as it had been read before.
    // (2026-12-30) Refused, that is said, like every other step: it looked as if there were no extract, and the next try
    // made a second one.
    const notMarked = (error: unknown) =>
      sayNotSaved(plugin, 'The extract is made, but its words could not be marked in the text.', error);
    const lineNow = await plugin.rem.findOne(rem._id).then((now) => now ?? rem, async (error) => void (await notMarked(error)));
    if (!lineNow) return extractRem;
    const frontText = lineNow.text || [];
    const backText = lineNow.backText || [];

    // Plain text extractor — non-text nodes (i:'q' pins etc.) contribute empty
    // string. This gives us text-only positions that are immune to RemNote's
    // reference node cursor-width (which counts i:'q' as 2 chars, not 1).
    const rtPlainStr = (rt: RichTextInterface): string =>
      rt
        .map((item: any) =>
          typeof item === 'string' ? item : item.i === 'm' ? item.text || '' : ''
        )
        .join('');

    const frontStr = rtPlainStr(frontText);
    const backStr = rtPlainStr(backText);
    const selStr = rtPlainStr(selection.richText as RichTextInterface);
    const selLen = selStr.length;
    const hasBackText = backText.length > 0;

    // Detect which section contains the selection via string-matching
    // (text-only positions). Prefer front; fall back to back; fall back to
    // r_start heuristic.
    let isBack = false;
    let sect_r_start = 0;

    // FORK (2026-12-28, reproduced live): of all the places where the words stand, front and back, the one nearest to
    // where RemNote says the selection begins. Upstream took the first: in "the gap and the gap" the first "gap" got
    // the mark and the pin for the second. RemNote counts 2 for what is no text (a pin), and 2 between front and back.
    const cursorAt = (rt: RichTextInterface, textAt: number): number => {
      let text = 0;
      let cursor = 0;
      for (const item of rt) {
        const length = rtPlainStr([item]).length;
        if (length > 0 && text + length > textAt) break;
        text += length;
        cursor += length || 2;
      }
      return cursor + Math.max(0, textAt - text);
    };
    // (2026-12-31, reproduced live) The words' own place: with a formula in front of them the selection begins before them, and
    // the mark went to the same words nearer to the formula.
    const wordsStart = r_start + cursorAt(selection.richText as RichTextInterface, 0);
    const nearest = (rt: RichTextInterface, all: string, offset: number) => {
      let best = { at: -1, off: Infinity };
      for (let at = selStr ? all.indexOf(selStr) : -1; at >= 0; at = all.indexOf(selStr, at + 1)) {
        const off = Math.abs(offset + cursorAt(rt, at) - wordsStart);
        if (off < best.off) best = { at, off };
      }
      return best;
    };
    const backStarts = cursorAt(frontText, frontStr.length) + 2;

    // FORK (2026-12-30, reproduced live): a formula, a picture or a reference alone has no words to look for, and got no pin.
    // It goes right behind the thing itself, the one nearest to where the selection ends; at the end of the line, as
    // before, should that not be found.
    if (!selStr) {
      const selected = whatItIs(selection.richText[selection.richText.length - 1]);
      const r_end = Math.max(selection.range.start, selection.range.end);
      let best = { back: false, behind: frontText.length, off: Infinity };
      const look = (rt: RichTextInterface, back: boolean, cursor: number) =>
        rt.forEach((item, i) => {
          cursor += rtPlainStr([item]).length || 2;
          const off = Math.abs(cursor - r_end);
          if (whatItIs(item) === selected && off < best.off) best = { back, behind: i + 1, off };
        });
      look(frontText, false, 0);
      look(backText, true, backStarts);
      const side = [...(best.back ? backText : frontText)];
      side.splice(best.behind, 0, { i: 'q', _id: extractRem._id, pin: true });
      await (best.back ? rem.setBackText(side) : rem.setText(side)).catch(notMarked);
      return extractRem;
    }

    const inFront = nearest(frontText, frontStr, 0);
    const inBack = hasBackText ? nearest(backText, backStr, backStarts) : { at: -1, off: Infinity };
    const posInFront = inFront.at;
    const posInBack = inBack.at;

    if (posInFront >= 0 && inFront.off <= inBack.off) {
      isBack = false;
      sect_r_start = posInFront;
    } else if (posInBack >= 0) {
      isBack = true;
      sect_r_start = posInBack;
    } else if (rtPlainStr(rem.text || []).includes(selStr) || rtPlainStr(rem.backText || []).includes(selStr)) {
      // FORK (2026-12-26): the words were in the line and have been changed since: nothing to mark there.
      return extractRem;
    } else {
      // Last resort: use r_start directly (may still be slightly off for rems
      // with pins)
      isBack = false;
      sect_r_start = r_start;
    }

    const sect_r_end = sect_r_start + selLen;

    // Process rich text using text-only positions (non-text nodes have length
    // 0 and pass through unchanged). This avoids any mismatch with RemNote's
    // cursor model for pins.
    // FORK (2026-12-31, reproduced live): the pin goes behind all that was selected. "energy E" had it between the word and the
    // formula. So many things that are no text were selected behind the last words:
    const isText = (item: any) => rtPlainStr([item]).length > 0;
    const behindWords = selection.richText.length - 1 - (selection.richText as any[]).map(isText).lastIndexOf(true);
    const processRichText = (
      richText: RichTextInterface,
      localStart: number,
      localEnd: number
    ): RichTextInterface => {
      const newArray: any[] = [];
      const pin = { i: 'q', _id: extractRem._id, pin: true };
      let currIdx = 0;
      let pinInserted = false;
      let toCome = 0; // of those, still to come before the pin
      for (const item of richText) {
        if (toCome > 0 && isText(item)) {
          newArray.push(pin); // the line has changed since: right here, then
          toCome = 0;
        } else if (toCome > 0) {
          newArray.push(item);
          if (--toCome === 0) newArray.push(pin);
          continue;
        }
        const isString = typeof item === 'string';
        const textNode = isString ? { i: 'm' as const, text: item } : (item as any);
        const nodeLen = textNode.i === 'm' ? textNode.text?.length || 0 : 0;

        if (nodeLen === 0) {
          // Non-text node: insert the new pin here if the selection ends
          // exactly at this point
          if (!pinInserted && currIdx >= localEnd && localEnd > localStart) {
            newArray.push(pin);
            pinInserted = true;
          }
          newArray.push(item);
        } else {
          const nodeStart = currIdx;
          const nodeEnd = currIdx + nodeLen;

          if (nodeEnd <= localStart || nodeStart >= localEnd) {
            newArray.push(item);
          } else {
            const textStr = textNode.text || '';
            const relStart = Math.max(0, localStart - nodeStart);
            const relEnd = Math.min(nodeLen, localEnd - nodeStart);

            if (relStart > 0) {
              newArray.push({ ...textNode, text: textStr.substring(0, relStart) });
            }
            newArray.push({
              ...textNode,
              text: textStr.substring(relStart, relEnd),
              [RICH_TEXT_FORMATTING.HIGHLIGHT]: 6, // RemColor.Blue = 6
            });
            if (nodeEnd >= localEnd) {
              toCome = relEnd === nodeLen ? behindWords : 0;
              if (toCome === 0) newArray.push(pin);
              pinInserted = true;
            }
            if (relEnd < nodeLen) {
              newArray.push({ ...textNode, text: textStr.substring(relEnd) });
            }
          }
          currIdx += nodeLen;
        }
      }
      if (toCome > 0 || (!pinInserted && localEnd <= currIdx && localStart < currIdx)) {
        newArray.push(pin);
      }
      return newArray;
    };

    // 6. Save the Changes
    // FORK (2026-12-28): the extract is there by now; only its words are not marked when RemNote refuses this.
    await (isBack
      ? rem.setBackText(processRichText(backText, sect_r_start, sect_r_end))
      : rem.setText(processRichText(frontText, sect_r_start, sect_r_end))
    ).catch(notMarked);

    return extractRem;
  } else if (selection.type === SelectionType.Rem) {
    const selected = (await plugin.rem.findMany(selection.remIds)) || [];
    // Before the flag below goes up: this can wait on the user for a while.
    const rems = await confirmNoDuplicateSource(plugin, selected);
    // Single outer flag bracket for the entire batch — each initIncrementalRem
    // skips its own flag management so the flag stays UP for the whole loop.
    await plugin.storage.setSession('plugin_operation_active', true);
    // FORK (2026-12-26): one Rem that RemNote refuses (it has been said) does not end the batch.
    const made: PluginRem[] = [];
    let newOnes = 0; // FORK (2026-12-28)
    try {
      for (const rem of rems) {
        const wasIncremental = await rem.hasPowerup(powerupCode).catch(() => false);
        await initIncrementalRem(plugin, rem, {
          skipFlagManagement: true,
          skipInitialCascade: options?.skipInitialCascade,
        }).then(() => {
          made.push(rem);
          if (!wasIncremental) newOnes++;
        }, () => undefined);
      }
    } finally {
      // Normally we DON'T clear the flag here — each initIncrementalRem fires
      // pendingInheritanceCascade, and the cascade tracker clears the flag when
      // the cascade completes.
      //
      // But when skipInitialCascade is set (priority popup will follow and its
      // intervalBatchSave fires the real cascade), no cascade runs to clear the
      // flag — so we must clear it here ourselves. Also clear defensively if no
      // rems were processed (e.g., empty selection).
      // FORK (2026-12-28, reproduced live): nor does one run for a Rem that was incremental already. The flag stayed up,
      // and no tag taken off and no date changed by hand was dealt with until the plugin's next job.
      if (newOnes === 0 || options?.skipInitialCascade) await endOperationSuppression(plugin);
    }
    return made;
  } else {
    // WebReader or other reader selection — fall back to addHighlight +
    // initIncrementalRem. Note: PDF iframe selections are unreachable here
    // because getSelection() returns undefined for them and we already
    // returned early above.
    const highlight = await plugin.reader.addHighlight();
    if (!highlight) {
      return;
    }
    // FORK (2026-12-26): a failure has been said by initIncrementalRem; the highlight stays.
    return initIncrementalRem(plugin, highlight, {
      skipInitialCascade: options?.skipInitialCascade,
    }).then(() => highlight, () => undefined);
  }
};
