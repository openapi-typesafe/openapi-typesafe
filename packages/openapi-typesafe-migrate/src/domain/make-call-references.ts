import type { VariableReference } from "./file-variables.js";
import type { MakeReading } from "./make-programs.js";
import { type KnownTexts, knownWordsText } from "./make-value-ranges.js";
import { PARSED_COMMAND_READER } from "./shell-policy/parsed-commands.js";

/**
 * Make calls written as whole words of a recipe (`$(if $(X),-it,--alphabetize)`), read as
 * references to the words they may give (ADR-048, eighteenth review), so the old flags they
 * may give get a step that names them.
 */

/** Where a word reads its known texts: deep at a use, plain inside an assignment value. */
export type TextsAt = (offset: number) => KnownTexts;

/** Whether an offset is in the value of an assignment, by binary search over their spans. */
export function valueSpansOf({ assignments }: MakeReading): (offset: number) => boolean {
  const spans = assignments
    .map(({ valueStart, valueEnd }) => [valueStart, valueEnd] as const)
    .sort(([left], [right]) => left - right);
  return (offset) => {
    let low = 0;
    let high = spans.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((spans[middle]?.[0] ?? 0) <= offset) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }
    const span = spans[low - 1];
    return span !== undefined && offset < span[1];
  };
}

/**
 * A word that is a make call as a reference to its value: the words it may give where the tool
 * knows them (`knownWordsText`); else none, and the word is a value the tool does not know.
 */
function callReference(
  texts: KnownTexts,
  written: string,
  offset: number,
): VariableReference | undefined {
  const value = knownWordsText(texts, written, offset);
  return value === undefined ? undefined : { written, value, reader: PARSED_COMMAND_READER };
}

/**
 * The call references of a reading. A call inside the last call read (the shell reads each
 * nested `$(…)` of a make call as a reference of its own) is part of that call's words, so it
 * is not read again: reading each of a nest of n calls would cost n times its length. A call in
 * an assignment value is read with the value, whose options are patched in place.
 */
export function callReferences(textsAt: TextsAt, isInValue: (offset: number) => boolean) {
  let covered = { start: 0, end: 0 };
  return (written: string, offset: number): VariableReference | undefined => {
    const isNested = offset >= covered.start && offset + written.length <= covered.end;
    if (isNested || isInValue(offset)) {
      return undefined;
    }
    covered = { start: offset, end: offset + written.length };
    return callReference(textsAt(offset), written, offset);
  };
}
