import type { TextRange } from "../make-line-text.js";
import type { MakeAssignment, MakeLines } from "../make-lines.js";
import { findInvocations } from "../shell-invocations/invocation-finder.js";
import type { ShellCommand, ShellWord } from "../shell-word-parts.js";
import { type EmbeddedScript, EmbeddedScriptBuilder } from "../source/embedded-script.js";
import { sourceOffset, sourceRange, sourceSpan } from "../source/source-map.js";
import type { Span } from "../source/span.js";
import { appendMakeText, type MakeText, makeText, rangesMakeText } from "./make-text.js";
import { recipeLineScript } from "./recipe-scripts.js";

/**
 * Where the make reader finds the command lines of make text (ADR-048 step 4): each range (a
 * recipe line, the value of an assignment, an argument of a make function) is read as make gives
 * it to a shell, with its references as holes and each `$$` as `$`, by the shared lexer and
 * InvocationFinder. Each simple command is a list of words placed in the make text: a word that
 * the text writes in one stretch has its span there; any other one carries where each of its
 * characters is written. No mask hides a reference from a splitter: a hole is a part of a word.
 */

/** A word of a script as a word of the make text it is derived from. */
function placedWord(script: EmbeddedScript, text: string, word: ShellWord): ShellWord {
  const span = word.written === undefined ? sourceSpan(script.map, word) : undefined;
  if (span !== undefined) {
    const { value } = word;
    return { start: span.start, end: span.end, value, raw: text.slice(span.start, span.end) };
  }
  const offsets = word.written ?? Array.from(word.raw, (_, index) => word.start + index);
  const written = offsets.map((offset) => sourceOffset(script.map, offset));
  const { start, end } = sourceRange(script.map, word);
  return { start, end, value: word.value, raw: word.raw, written };
}

/** The simple commands of a script of make text, each word placed in the make text. */
function scriptCommands(script: EmbeddedScript, text: string): ShellCommand[] {
  const holes = script.holes.map((hole) => hole.span);
  return findInvocations(script.text, holes)
    .invocations.filter((invocation) => invocation.words.length > 0)
    .map((invocation) => invocation.words.map((word) => placedWord(script, text, word)));
}

/** The script of one range of make text, as a shell gets it after make. */
function rangeScript(whole: MakeText, range: Span): EmbeddedScript {
  const make = rangesMakeText(whole, [range]);
  const builder = new EmbeddedScriptBuilder(make.text, range.start, make.holes);
  appendMakeText(builder, make, range);
  return builder.build("line");
}

/** The simple commands of some ranges of make text, each word placed in the make text. */
export const makeCommands = (whole: MakeText, ranges: readonly Span[]): ShellCommand[] =>
  ranges.flatMap((range) => scriptCommands(rangeScript(whole, range), whole.text));

/**
 * The value of each assignment (in start order) without the assignments that eval text inside it
 * holds (`define RULE` and its `GEN := …`): each of those is a line of make, whose own value is
 * read as its own range. A child is skipped with the assignments inside it.
 */
function valueRanges(assignments: readonly MakeAssignment[]): TextRange[] {
  const ranges: TextRange[] = [];
  assignments.forEach(({ valueStart, valueEnd }, index) => {
    let from = valueStart;
    let next = index + 1;
    while (next < assignments.length && (assignments[next] as MakeAssignment).start < valueEnd) {
      const child = assignments[next] as MakeAssignment;
      ranges.push({ start: from, end: Math.max(from, child.start) });
      from = Math.max(from, child.valueEnd);
      next = afterInside(assignments, next, from);
    }
    ranges.push({ start: from, end: Math.max(from, valueEnd) });
  });
  return ranges.filter(({ start, end }) => end > start);
}

/** The index of the first assignment after `at` that starts at or after `end`. */
function afterInside(assignments: readonly MakeAssignment[], at: number, end: number): number {
  let next = at + 1;
  while (next < assignments.length && (assignments[next] as MakeAssignment).start < end) {
    next++;
  }
  return next;
}

const firstStart = (command: ShellCommand): number => command[0]?.start ?? 0;

/**
 * The command lines of a Makefile's text, in order: the value of each assignment, also of one in
 * eval text, and each recipe line of its rules as make gives it to the shell (recipe-scripts.ts).
 */
export function makefileCommands(text: string, lines: MakeLines): ShellCommand[] {
  const make = makeText(text);
  const ordered = [...lines.assignments].sort((left, right) => left.start - right.start);
  const values = makeCommands(make, valueRanges(ordered));
  const recipes = lines.rules.flatMap(({ recipes: ranges, recipePrefix }) =>
    ranges.flatMap((range) => scriptCommands(recipeLineScript(make, range, recipePrefix), text)),
  );
  return [...values, ...recipes].sort((left, right) => firstStart(left) - firstStart(right));
}
