import type { FunctionCall } from "./make-expansions.js";
import type { TextRange } from "./make-line-text.js";
import type { MakeLines } from "./make-line-types.js";

/**
 * An eval call that is a Makefile line of its own (`$(eval FLAGS := --alphabetize)`) at the top
 * level, outside any recipe, value or conditional block, whose text has no reference: make runs
 * it where the line is, as the plain line its text is. Its assignments are read in order, as
 * plain lines are, not as evaluated text that make runs where it expands the call. The places
 * are found by binary search over ranges sorted once, and each line test reads only the blanks
 * around the call, so many calls stay linear.
 */

const NEWLINE = "\n";
/** What an argument that is not one plain line holds: a reference, or a line break. */
const NOT_PLAIN_RE = /[$\n]/;
const COMMENT = "#";
const SPACE = " ";
const TAB = "\t";

/** Whether only spaces are between the start of the line and `at`. */
function startsLine(text: string, at: number): boolean {
  let index = at - 1;
  while (index >= 0 && text[index] === SPACE) {
    index -= 1;
  }
  return index < 0 || text[index] === NEWLINE;
}

/** Whether only blanks, then a comment or the end of the line, follow `at`. */
function endsLine(text: string, at: number): boolean {
  let index = at;
  while (text[index] === SPACE || text[index] === TAB) {
    index += 1;
  }
  return index >= text.length || text[index] === NEWLINE || text[index] === COMMENT;
}

/** The index of the last of the sorted values at or before `at`, or -1. */
function lastAtOrBefore(starts: readonly number[], at: number): number {
  let low = 0;
  let high = starts.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((starts[middle] ?? 0) <= at) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low - 1;
}

/** The recipes and values of the lines, which do not overlap, sorted by start. */
function holderRanges(lines: MakeLines): TextRange[] {
  const recipes = lines.rules.flatMap(({ recipes: own }) => own);
  const values = lines.assignments.map(({ valueStart, valueEnd }) => ({
    start: valueStart,
    end: valueEnd,
  }));
  return [...recipes, ...values].sort((left, right) => left.start - right.start);
}

/** The depth of conditional blocks after each conditional directive, in order. */
function conditionalDepths(lines: MakeLines): { starts: number[]; depths: number[] } {
  let depth = 0;
  const depths = lines.conditionals.map(({ kind }) => {
    depth += kind === "if" ? 1 : 0;
    depth -= kind === "endif" ? 1 : 0;
    return depth;
  });
  return { starts: lines.conditionals.map(({ start }) => start), depths };
}

/** The sorted recipes and values of the lines, and the conditional depth after each directive. */
function placesOf(lines: MakeLines) {
  const holders = holderRanges(lines);
  const { starts: blocks, depths } = conditionalDepths(lines);
  return { holders, starts: holders.map(({ start }) => start), blocks, depths };
}

/** Whether each eval call of the lines' text is a plain Makefile line that make reads in order. */
export function ownLineEvals(text: string, lines: MakeLines): (call: FunctionCall) => boolean {
  // Sorted only when a call passes the line test: a part with no such call costs nothing more.
  let places: { holders: TextRange[]; starts: number[]; blocks: number[]; depths: number[] };
  return (call) => {
    const isLine = startsLine(text, call.call.start) && endsLine(text, call.call.end);
    if (!isLine || NOT_PLAIN_RE.test(text.slice(call.start, call.end))) {
      return false;
    }
    places ??= placesOf(lines);
    const holder = places.holders[lastAtOrBefore(places.starts, call.call.start)];
    const isHeld = holder !== undefined && call.call.end <= holder.end;
    const block = lastAtOrBefore(places.blocks, call.call.start);
    return !isHeld && (places.depths[block] ?? 0) === 0;
  };
}
