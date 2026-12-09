import type { TextRange } from "../make-line-text.js";
import type { MakeAssignment, MakeLines } from "../make-lines.js";
import { findInvocations } from "../shell-invocations/invocation-finder.js";
import type { ShellCommand, ShellWord } from "../shell-word-parts.js";
import {
  type EmbeddedScript,
  EmbeddedScriptBuilder,
  HOLE_STAND_IN,
  type SourceHole,
} from "../source/embedded-script.js";
import {
  composeMaps,
  sourceEnd,
  sourceOffset,
  sourceRange,
  sourceSpan,
} from "../source/source-map.js";
import type { Span } from "../source/span.js";
import {
  type ExpansionLevels,
  evaluatedMakeText,
  expansionLevels,
  isExpandedIn,
} from "./evaluated-text.js";
import { appendMakeText, type MakeText, makeText, rangesMakeText } from "./make-text.js";
import { recipeLineScript } from "./recipe-scripts.js";
import { withHoleTexts } from "./short-holes.js";

/** Whether a hole of make text is read elsewhere, so a script holds it short. */
type IsShortHole = (hole: SourceHole) => boolean;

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
  const ends = word.writtenEnds ?? offsets.map((offset) => offset + 1);
  const writtenEnds = ends.map((offset) => sourceEnd(script.map, offset));
  const { start, end } = sourceRange(script.map, word);
  return { start, end, value: word.value, raw: word.raw, written, writtenEnds };
}

/** The simple commands of a script of make text, each word placed in the make text. */
function scriptCommands(script: EmbeddedScript, text: string): ShellCommand[] {
  const holes = script.holes.map((hole) => hole.span);
  const hasShortHoles = script.text.includes(HOLE_STAND_IN);
  const placed = (word: ShellWord): ShellWord =>
    hasShortHoles
      ? withHoleTexts(script, text, word, placedWord(script, text, word))
      : placedWord(script, text, word);
  return findInvocations(script.text, holes)
    .invocations.filter((invocation) => invocation.words.length > 0)
    .map((invocation) => invocation.words.map((word) => placed(word)));
}

/** The script of one range of make text, as a shell gets it after make. */
function rangeScript(whole: MakeText, range: Span, isShort?: IsShortHole): EmbeddedScript {
  const make = rangesMakeText(whole, [range]);
  const builder = new EmbeddedScriptBuilder(make.text, range.start, make.holes);
  appendMakeText(builder, make, range, isShort);
  return builder.build("line");
}

/**
 * The simple commands of some ranges of make text, each word placed in the make text. A hole that
 * `isShort` is read elsewhere: the script holds it short (short-holes.ts).
 */
export const makeCommands = (
  whole: MakeText,
  ranges: readonly Span[],
  isShort?: IsShortHole,
): ShellCommand[] =>
  ranges.flatMap((range) => scriptCommands(rangeScript(whole, range, isShort), whole.text));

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
 * The commands of one value range. A value in eval text is read as make leaves it for eval
 * (evaluated-text.ts): each word maps back to the whole Source text that writes it, so
 * `openapi-typescript$$$$(V)` is one word, and a step names all of it.
 */
function valueCommands(whole: MakeText, range: TextRange, levels: ExpansionLevels): ShellCommand[] {
  if (!isExpandedIn(levels, range)) {
    return scriptCommands(rangeScript(whole, range), whole.text);
  }
  const derived = evaluatedMakeText(whole.text, range, levels);
  const script = rangeScript(makeText(derived.text), { start: 0, end: derived.text.length });
  return scriptCommands({ ...script, map: composeMaps(derived.map, script.map) }, whole.text);
}

/**
 * The command lines of a Makefile's text, in order: the value of each assignment, also of one in
 * eval text (`levels` say where make expands text before eval reads it), and each recipe line
 * of its rules as make gives it to the shell (recipe-scripts.ts).
 */
export function makefileCommands(
  text: string,
  lines: MakeLines,
  levels: ExpansionLevels = expansionLevels([]),
): ShellCommand[] {
  const make = makeText(text);
  const ordered = [...lines.assignments].sort((left, right) => left.start - right.start);
  const values = valueRanges(ordered).flatMap((range) => valueCommands(make, range, levels));
  const recipes = lines.rules.flatMap(({ recipes: ranges, recipePrefix }) =>
    ranges.flatMap((range) => scriptCommands(recipeLineScript(make, range, recipePrefix), text)),
  );
  return [...values, ...recipes].sort((left, right) => firstStart(left) - firstStart(right));
}
