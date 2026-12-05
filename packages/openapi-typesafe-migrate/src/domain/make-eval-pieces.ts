import { EVAL, type Expansion, expansionsIn, FUNCTION_HEAD_PATTERN } from "./make-expansions.js";
import type { TextRange } from "./make-line-text.js";
import { referenceCloses } from "./make-reference-closes.js";

/**
 * Eval text nested deeper than the tool reads it (make-evaluations.ts `MAX_EVAL_NESTING`) is
 * uncertain text. As a whole, each eval call inside it is one make reference, whose text the
 * shell never sees, so it is read in pieces: the text of each nesting level outside the eval
 * calls in it, and the argument of each of those calls the same way. Each character is in one
 * piece, and the closes of the whole text are found once, so the work is linear however deep.
 */

/** The eval calls inside `range`, also inside other expansions, but not inside an eval call. */
function evalCallsIn(text: string, closes: ReadonlyMap<number, number>, range: TextRange) {
  const head = new RegExp(FUNCTION_HEAD_PATTERN, "y");
  const calls: { readonly call: Expansion; readonly argument: TextRange }[] = [];
  const pending: Expansion[] = [range];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    for (const expansion of expansionsIn(text, closes, next)) {
      head.lastIndex = expansion.start;
      const written = head.exec(text);
      if (written?.[1] === EVAL && head.lastIndex <= expansion.end) {
        const argument = { start: head.lastIndex, end: expansion.end - 1 };
        calls.push({ call: expansion, argument });
      } else {
        pending.push({ start: expansion.start + 2, end: expansion.end - 1 });
      }
    }
  }
  return calls.sort((left, right) => left.call.start - right.call.start);
}

/** The pieces of the eval texts `ranges` of `text`, each outside the eval calls in it. */
export function evalTextPieces(text: string, ranges: readonly TextRange[]): TextRange[] {
  const closes = referenceCloses(text);
  const pieces: TextRange[] = [];
  const levels: TextRange[] = [...ranges];
  for (let level = levels.pop(); level !== undefined; level = levels.pop()) {
    let at = level.start;
    for (const { call, argument } of evalCallsIn(text, closes, level)) {
      pieces.push({ start: at, end: call.start });
      levels.push(argument);
      at = call.end;
    }
    pieces.push({ start: at, end: level.end });
  }
  return pieces
    .filter(({ start, end }) => start < end)
    .sort((left, right) => left.start - right.start);
}
