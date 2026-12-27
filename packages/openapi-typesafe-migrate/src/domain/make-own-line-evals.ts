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

/**
 * Whether what comes before each plain call, in order, is the start of a line: only spaces (a
 * tab there starts a recipe line), or only blanks after a plain call that is. Make expands a line
 * of several (`$(eval A := 1) $(eval B := 2)`) left to right, each as the plain line its text
 * is, and the line itself expands to blanks. Each gap is read once, so the work is linear.
 */
function startsLines(text: string, plain: readonly FunctionCall[]): boolean[] {
  const found: boolean[] = [];
  plain.forEach((call, index) => {
    let at = call.call.start - 1;
    let hasTab = false;
    while (at >= 0 && (text[at] === SPACE || text[at] === TAB)) {
      hasTab ||= text[at] === TAB;
      at -= 1;
    }
    const before = plain[index - 1];
    if (before !== undefined && before.call.end === at + 1) {
      found.push(found[index - 1] === true);
    } else {
      found.push(!hasTab && (at < 0 || text[at] === NEWLINE));
    }
  });
  return found;
}

/** Whether only blanks, plain calls, then a comment or the line's end follow each plain call. */
function endsLines(text: string, plain: readonly FunctionCall[]): boolean[] {
  const found: boolean[] = new Array<boolean>(plain.length).fill(false);
  for (let index = plain.length - 1; index >= 0; index -= 1) {
    let at = plain[index]?.call.end ?? 0;
    while (text[at] === SPACE || text[at] === TAB) {
      at += 1;
    }
    const next = plain[index + 1];
    found[index] =
      next !== undefined && next.call.start === at
        ? found[index + 1] === true
        : at >= text.length || text[at] === NEWLINE || text[at] === COMMENT;
  }
  return found;
}

/** The plain calls (whose argument is one plain line) that are lines of their own. */
function lineCalls(text: string, calls: readonly FunctionCall[]): Set<FunctionCall> {
  const plain = calls
    .filter((call) => !NOT_PLAIN_RE.test(text.slice(call.start, call.end)))
    .sort((left, right) => left.call.start - right.call.start);
  const starts = startsLines(text, plain);
  const ends = endsLines(text, plain);
  return new Set(plain.filter((_, index) => starts[index] === true && ends[index] === true));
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
export function ownLineEvals(
  text: string,
  lines: MakeLines,
  calls: readonly FunctionCall[],
): (call: FunctionCall) => boolean {
  // Sorted only when a call passes the line test: a part with no such call costs nothing more.
  let places: { holders: TextRange[]; starts: number[]; blocks: number[]; depths: number[] };
  const own = lineCalls(text, calls);
  return (call) => {
    if (!own.has(call)) {
      return false;
    }
    places ??= placesOf(lines);
    const holder = places.holders[lastAtOrBefore(places.starts, call.call.start)];
    const isHeld = holder !== undefined && call.call.end <= holder.end;
    const block = lastAtOrBefore(places.blocks, call.call.start);
    return !isHeld && (places.depths[block] ?? 0) === 0;
  };
}
