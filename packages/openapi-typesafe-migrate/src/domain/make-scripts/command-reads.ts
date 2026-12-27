import type { AppendedValue } from "../argument-findings.js";
import { withoutRecipePrefix } from "../file-variables.js";
import { type FunctionCall, isReadCall } from "../make-expansions.js";
import type { MakeWordVariables } from "../make-variables.js";
import type { EmbeddedRead } from "../shell-policy/embedded-findings.js";
import type { ShellCommand, ShellWord } from "../shell-word-parts.js";
import { EmbeddedScriptBuilder } from "../source/embedded-script.js";
import { composeMaps, derivedSpan, identityMap } from "../source/source-map.js";
import type { Span } from "../source/span.js";
import { type ExpansionLevels, evaluatedMakeText, isExpandedIn } from "./evaluated-text.js";
import { appendMakeText, type MakeText, makeText, rangesMakeText } from "./make-text.js";
import { type MakeScriptRead, placedVariables } from "./makefile-scripts.js";
import type { ValuePaster } from "./paste-choices.js";
import { pastedScript } from "./pasted-values.js";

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

/** What the commands of make text are read with. */
export interface CommandContext {
  readonly words: MakeWordVariables;
  /** Where make expands text before eval reads it (evaluated-text.ts). */
  readonly levels: ExpansionLevels;
}

/**
 * The make text that a command's pieces are read from, with its map to the joined text: the
 * joined text itself, or, for a command in eval text, that text as make leaves it for eval, so
 * `openapi-typescript$$$$(V)` is the recipe's `openapi-typescript$$(V)`, one word.
 */
function commandText(whole: MakeText, ranges: readonly Span[], levels: ExpansionLevels) {
  const span = { start: (ranges[0] as Span).start, end: (ranges.at(-1) as Span).end };
  if (!isExpandedIn(levels, span)) {
    const map = identityMap({ start: 0, end: whole.text.length });
    return { make: rangesMakeText(whole, ranges), map, ranges };
  }
  const derived = evaluatedMakeText(whole.text, span, levels);
  const inDerived = ranges.map((range) => derivedSpan(derived.map, range));
  return { make: makeText(derived.text), map: derived.map, ranges: inDerived };
}

/** The read of one command of make text that is no recipe, mapped to the joined text. */
function commandRead(whole: MakeText, command: ShellCommand, context: CommandContext) {
  const pieces = commandPieces(whole.text, command).map((piece) => ({
    start: (piece[0] as ShellWord).start,
    end: (piece.at(-1) as ShellWord).end,
  }));
  const { make, map, ranges } = commandText(whole, pieces, context.levels);
  const builder = new EmbeddedScriptBuilder(make.text, (ranges[0] as Span).start, make.holes);
  // A call whose arguments are read as their own commands is held short: its text is read there.
  const isShort = isReadCall(make.text);
  ranges.forEach((range, index) => {
    if (index > 0) {
      builder.write(BLANK, range.start);
    }
    appendMakeText(builder, make, range, isShort);
  });
  const script = builder.build("line");
  const placed = { text: make.text, map, joined: make.text };
  const read: EmbeddedRead = {
    script: { ...script, map: composeMaps(map, script.map) },
    variablesIn: (runMap) => placedVariables(context.words, runMap, placed),
    isOutputValue: isShellAssignmentCommand(whole.text, command),
  };
  return read;
}

/** An assignment whose value is the output of a shell command, up to the end of its operator. */
const SHELL_ASSIGNMENT_RE = /^[ \t]*(?:(?:override|export)[ \t]+)*[^\s:#=!]+[ \t]*!=[ \t]*$/;
const LINE_BREAK = "\n";
const SHELL_ASSIGN = "!=";

/**
 * Whether a command is the value of a `!=` assignment (`C != printf '…'`): what it writes is the
 * value, which a recipe may run (round 22), as a `$(shell …)` call's is. Only a command right
 * after `!=` reads its line, so many commands on one long line cost its length once.
 */
function isShellAssignmentCommand(text: string, command: ShellCommand): boolean {
  const start = command[0]?.start ?? 0;
  let end = start;
  while (end > 0 && BLANKS.has(text[end - 1] as string)) {
    end -= 1;
  }
  if (!text.startsWith(SHELL_ASSIGN, end - SHELL_ASSIGN.length)) {
    return false;
  }
  const lineStart = text.lastIndexOf(LINE_BREAK, start - 1) + 1;
  return SHELL_ASSIGNMENT_RE.test(text.slice(lineStart, start));
}

/** The characters that end the text before a value or a line of it: an operator or a break. */
const LINE_STARTS: ReadonlySet<string> = new Set(["=", "\n"]);

/**
 * Whether a command starts a value (`GEN = @npx …`) or a line of it (`define`): where make
 * pastes it at the start of a recipe line, it reads `@`, `-` and `+` there as the prefix.
 * After `&&` or `;` they are part of the word (`cd api && @npx` runs no `npx`).
 */
function startsLine(text: string, command: ShellCommand): boolean {
  let at = command[0]?.start ?? 0;
  while (at > 0 && BLANKS.has(text[at - 1] as string)) {
    at -= 1;
  }
  return at === 0 || LINE_STARTS.has(text[at - 1] as string);
}

/**
 * The reads of the commands of make text that is no recipe. A command that starts a value or a
 * line of it (above) is read after the recipe prefix characters (`GEN = @npx openapi-typescript`),
 * as the program of the value is (file-variables.ts `runsGenerator`).
 */
export const commandReads = (
  make: MakeText,
  commands: readonly ShellCommand[],
  context: CommandContext,
): EmbeddedRead[] =>
  commands
    .filter((command) => command.length > 0)
    .map((command) => {
      const read = startsLine(make.text, command) ? withoutRecipePrefix(command) : command;
      return commandRead(make, read, context);
    });

/**
 * The reads of the commands of `$(shell …)` calls: make gives the argument, expanded, to one
 * shell as a whole script, wherever the call is (a value, a recipe line, another call).
 */
export function shellCallReads(
  whole: MakeText,
  calls: readonly FunctionCall[],
  paster: ValuePaster,
): MakeScriptRead[] {
  const { words } = paster;
  const placed = {
    text: whole.text,
    map: identityMap({ start: 0, end: whole.text.length }),
    joined: whole.text,
  };
  return calls.map((call): MakeScriptRead => {
    const make = rangesMakeText(whole, [call]);
    const builder = new EmbeddedScriptBuilder(make.text, call.start, make.holes);
    appendMakeText(builder, make, call);
    // What the call's commands write is the call's value, which a recipe may run (round 22).
    const read: EmbeddedRead = {
      script: pastedScript(paster, builder.build("whole")),
      variablesIn: (runMap) => placedVariables(words, runMap, placed),
      isOutputValue: true,
    };
    return { read, start: call.call.start, end: call.call.end, isEvaluated: false };
  });
}

/** The reads of text appended to a variable's value, after the program the value runs. */
export const appendedReads = (
  make: MakeText,
  appended: readonly AppendedValue[],
  context: CommandContext,
): EmbeddedRead[] =>
  appended
    .filter((value) => value.words.length > 0)
    .map((value) => ({ ...commandRead(make, value.words, context), appendedTo: value.program }));
