import type { FileVariables } from "../file-variables.js";
import { expandedName } from "../reached-variables.js";
import type { ShellWord } from "../shell-word-parts.js";
import type { Span } from "../source/span.js";

/**
 * A word that expands one variable through a hole of its text (a Compose `$FLAGS`, ADR-048): the
 * file's tool fills it before the shell runs, so no set of the shell reaches it, only the values
 * the tool fills it with.
 */

/** The first hole, of holes sorted by start, that starts at `offset` or later. */
function firstFrom(holes: readonly Span[], offset: number): number {
  let low = 0;
  let high = holes.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((holes[middle] as Span).start < offset) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

/** Whether a whole-variable word's variable is a hole: a hole lies within the word. */
function isFilledWord(word: ShellWord, holes: readonly Span[]): boolean {
  const hole = holes[firstFrom(holes, word.start)];
  return hole !== undefined && hole.end <= word.end && expandedName(word.raw) !== undefined;
}

/** The variables of a text, with its hole words read from `filled` instead of its shell. */
export function withFilledWords(
  shell: FileVariables,
  filled: FileVariables,
  holes: readonly Span[],
): FileVariables {
  if (holes.length === 0) {
    return shell;
  }
  const of = (word: ShellWord): FileVariables => (isFilledWord(word, holes) ? filled : shell);
  return {
    programAt: (word) => of(word).programAt(word),
    referenceAt: (word) => of(word).referenceAt(word),
    holeValuesAt: (word) => of(word).holeValuesAt?.(word),
    isOpenHoleAt: (word) => of(word).isOpenHoleAt?.(word) === true,
    splitsAt: (word) => of(word).splitsAt?.(word) === true,
    singleValueAt: (word) => of(word).singleValueAt?.(word),
  };
}
