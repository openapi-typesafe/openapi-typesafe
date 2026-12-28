import { appendAll } from "./list-append.js";
import { EVAL, type Expansion, expansionsIn, FUNCTION_HEAD_PATTERN } from "./make-expansions.js";
import type { TextRange } from "./make-line-text.js";
import { referenceCloses } from "./make-reference-closes.js";

/**
 * Eval text nested deeper than the tool reads it (make-evaluations.ts `MAX_EVAL_NESTING`) is
 * uncertain text. As a whole, each eval call inside it is one make reference, whose text the
 * shell never sees, so it is read by levels: the text of each nesting level, where each eval
 * call in it is a hole (it expands to empty text, so the words around it stay one word), and
 * the argument of each of those calls the same way. Each character is read in one level,
 * outside its holes, and the closes of the whole text are found once, so the work is linear.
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

/** A nesting level of eval text, with the eval calls in it as holes. */
export interface EvalTextPiece extends TextRange {
  readonly holes: readonly TextRange[];
}

/** The levels of the eval texts `ranges` of `text`, each with the eval calls in it as holes. */
export function evalTextPieces(text: string, ranges: readonly TextRange[]): EvalTextPiece[] {
  const closes = referenceCloses(text);
  const pieces: EvalTextPiece[] = [];
  const levels: TextRange[] = [...ranges];
  for (let level = levels.pop(); level !== undefined; level = levels.pop()) {
    const calls = evalCallsIn(text, closes, level);
    appendAll(
      levels,
      calls.map(({ argument }) => argument),
    );
    pieces.push({
      ...level,
      holes: calls.map(({ call }) => ({ start: call.start, end: call.end })),
    });
  }
  return pieces
    .filter(({ start, end }) => start < end)
    .sort((left, right) => left.start - right.start);
}
