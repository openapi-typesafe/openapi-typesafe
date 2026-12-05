import type { AppendedValue } from "../argument-findings.js";
import type { FunctionCall } from "../make-expansions.js";
import type { MakeWordVariables } from "../make-variables.js";
import type { EmbeddedRead } from "../shell-policy/embedded-findings.js";
import type { ShellCommand, ShellWord } from "../shell-word-parts.js";
import { EmbeddedScriptBuilder } from "../source/embedded-script.js";
import { identityMap } from "../source/source-map.js";
import { appendMakeText, type MakeText, rangesMakeText } from "./make-text.js";
import { type MakeScriptRead, placedVariables } from "./makefile-scripts.js";

/**
 * The make text that is no recipe, as embedded scripts (ADR-048 step 4): the command line of an
 * assignment's value, with the parts that its chain joins to it (`+=` across lines, a reference
 * as its program word that make replaces by another value), the command line of a make function
 * (`$(shell …)`, the arguments of `$(if …)`), and text appended to a variable's value. The make
 * reader gives each as words of the joined text; the words of one piece of text are copied as
 * the Source writes them, with its references as holes and each `$$` as `$`, and make's own blank
 * joins two pieces. A word lies in one piece (make puts a blank at each join), so each word maps
 * back to its own piece; a span across two pieces maps to no Source, so it gives a step, never an
 * edit.
 */

const BLANKS: ReadonlySet<string> = new Set([" ", "\t"]);
const BLANK = " ";

/** Whether `next` follows `previous` in the same piece of text, with only blanks between. */
function isSamePiece(text: string, previous: ShellWord, next: ShellWord): boolean {
  if (next.start < previous.end) {
    return false;
  }
  // Stop at the first other character: two pieces can be far apart in the text.
  for (let at = previous.end; at < next.start; at++) {
    if (!BLANKS.has(text[at] as string)) {
      return false;
    }
  }
  return true;
}

/** The pieces of a command: runs of words that one stretch of the Source writes. */
function commandPieces(text: string, command: ShellCommand): ShellWord[][] {
  const pieces: ShellWord[][] = [];
  for (const word of command) {
    const piece = pieces.at(-1);
    const last = piece?.at(-1);
    if (piece !== undefined && last !== undefined && isSamePiece(text, last, word)) {
      piece.push(word);
    } else {
      pieces.push([word]);
    }
  }
  return pieces;
}

/** The read of one command of make text that is no recipe, mapped to the joined text. */
function commandRead(whole: MakeText, command: ShellCommand, words: MakeWordVariables) {
  const ranges = commandPieces(whole.text, command).map((piece) => ({
    start: (piece[0] as ShellWord).start,
    end: (piece.at(-1) as ShellWord).end,
  }));
  const make = rangesMakeText(whole, ranges);
  const builder = new EmbeddedScriptBuilder(make.text, command[0]?.start ?? 0, make.holes);
  ranges.forEach((range, index) => {
    if (index > 0) {
      builder.write(BLANK, range.start);
    }
    appendMakeText(builder, make, range);
  });
  const script = builder.build("line");
  const placed = { text: make.text, map: identityMap({ start: 0, end: make.text.length }) };
  const read: EmbeddedRead = {
    script,
    variablesIn: (runMap) => placedVariables(words, runMap, placed),
  };
  return read;
}

/** The reads of the commands of make text that is no recipe. */
export const commandReads = (
  make: MakeText,
  commands: readonly ShellCommand[],
  words: MakeWordVariables,
): EmbeddedRead[] =>
  commands
    .filter((command) => command.length > 0)
    .map((command) => commandRead(make, command, words));

/**
 * The reads of the commands of `$(shell …)` calls: make gives the argument, expanded, to one
 * shell as a whole script, wherever the call is (a value, a recipe line, another call).
 */
export function shellCallReads(
  whole: MakeText,
  calls: readonly FunctionCall[],
  words: MakeWordVariables,
): MakeScriptRead[] {
  const placed = { text: whole.text, map: identityMap({ start: 0, end: whole.text.length }) };
  return calls.map((call): MakeScriptRead => {
    const make = rangesMakeText(whole, [call]);
    const builder = new EmbeddedScriptBuilder(make.text, call.start, make.holes);
    appendMakeText(builder, make, call);
    const read: EmbeddedRead = {
      script: builder.build("whole"),
      variablesIn: (runMap) => placedVariables(words, runMap, placed),
    };
    return { read, start: call.call.start, end: call.call.end, isEvaluated: false };
  });
}

/** The reads of text appended to a variable's value, after the program the value runs. */
export const appendedReads = (
  make: MakeText,
  appended: readonly AppendedValue[],
  words: MakeWordVariables,
): EmbeddedRead[] =>
  appended
    .filter((value) => value.words.length > 0)
    .map((value) => ({ ...commandRead(make, value.words, words), appendedTo: value.program }));
