import type { Finding } from "./argument-findings.js";
import { maskedExpansion } from "./expansion-masks.js";
import { dollarIn, type TextRange } from "./make-line-text.js";
import { referenceCloses } from "./make-reference-closes.js";
import { makeCommands } from "./make-scripts/make-commands.js";
import { makeText } from "./make-scripts/make-text.js";
import { namesOriginalPackage } from "./package-names.js";
import type { ShellCommand } from "./shell-word-parts.js";

/**
 * Make expansions in a Makefile: `$(NAME)`, `${NAME}` and function calls such as `$(or …)`. Make
 * expands them before a recipe line reaches the shell, so the shell reads each as one word. The
 * functions that give one of their arguments as their value (`$(or $(GEN),npx
 * openapi-typescript)`, `$(strip …)`) have command text in those arguments, read where it is
 * written. Any other function computes a new text from its arguments (`$(firstword …)`,
 * `$(call …)`, `$(shell …)`), so a call of one that names an old package is reported. The text
 * of `$(eval …)` is Makefile text, read as such (make-evaluations.ts).
 */

const DOLLAR = "$";
const BLANK = " ";
const LINE_BREAK = "\n";
const ARGUMENT_SEPARATOR = ",";

/** A make expansion: where its `$` is and where it ends. */
export interface Expansion {
  readonly start: number;
  readonly end: number;
}

/**
 * The expansions of a text, outside one another; `$$` is a `$` for the shell. An expansion ends
 * at the close that matches its opener on its logical line (make-reference-closes.ts), found for
 * all openers in one pass: one left open is no expansion, and it is not scanned again.
 */
function expansionsOf(text: string): Expansion[] {
  return expansionsIn(text, referenceCloses(text), { start: 0, end: text.length });
}

/**
 * The expansions directly inside `range` of `text`, by the closes of the whole text. A body of
 * an expansion holds the closes of its own openers (a close pops the opener pushed last), so
 * they are the closes that the body alone gives, and each level is scanned once.
 */
export function expansionsIn(
  text: string,
  closes: ReadonlyMap<number, number>,
  range: Expansion,
): Expansion[] {
  const found: Expansion[] = [];
  for (let index = dollarIn(text, range.start, range.end); index !== -1; ) {
    const end = text[index + 1] === DOLLAR ? undefined : closes.get(index + 1);
    if (end !== undefined) {
      found.push({ start: index, end });
    }
    const next = end ?? (text[index + 1] === DOLLAR ? index + 2 : index + 1);
    index = dollarIn(text, next, range.end);
  }
  return found;
}

/** The text with each expansion turned into one masked word of the same length. */
function maskedAll(text: string): string {
  const parts: string[] = [];
  let copiedUpTo = 0;
  for (const { start, end } of expansionsOf(text)) {
    parts.push(text.slice(copiedUpTo, start), maskedExpansion(end - start));
    copiedUpTo = end;
  }
  parts.push(text.slice(copiedUpTo));
  return parts.join("");
}

/** A call of a function: where its argument text is, and where the whole call is. */
export interface FunctionCall extends TextRange {
  readonly call: TextRange;
}

/**
 * The text with each `$(…)` and `${…}` expansion turned into one word of the same length, so the
 * shell reads it as make passes it on. A call of `$(eval …)` (`evaluated`, apart from one
 * another) holds Makefile text, which make reads apart from the text around it and expands to
 * nothing: its head and closing parenthesis become line breaks, so the shell reads its argument
 * apart too, and the argument keeps its text, with its own expansions masked. A call inside
 * the argument of another (eval text that makes an eval call) is read so inside it.
 */
export function maskExpansions(text: string, evaluated: readonly FunctionCall[] = []): string {
  const sorted = [...evaluated].sort((a, b) => a.call.start - b.call.start);
  return maskedRange(text, { start: 0, end: text.length }, sorted);
}

/** The text of `range` masked (`maskExpansions`), with the calls inside it, sorted, read. */
function maskedRange(text: string, range: TextRange, calls: readonly FunctionCall[]): string {
  const masked = maskedAll(text.slice(range.start, range.end));
  // The pieces are joined once: putting each call into the whole text would copy it per call.
  const parts: string[] = [];
  let copiedUpTo = range.start;
  for (let index = 0; index < calls.length; ) {
    const { start, end, call } = calls[index] as FunctionCall;
    let after = index + 1;
    while (after < calls.length && (calls[after] as FunctionCall).call.start < call.end) {
      after++;
    }
    parts.push(
      masked.slice(copiedUpTo - range.start, call.start - range.start),
      `${LINE_BREAK}${BLANK.repeat(start - call.start - 1)}`,
      maskedRange(text, { start, end }, calls.slice(index + 1, after)),
      `${LINE_BREAK}${BLANK.repeat(call.end - end - 1)}`,
    );
    copiedUpTo = call.end;
    index = after;
  }
  parts.push(masked.slice(copiedUpTo - range.start));
  return parts.join("");
}

/**
 * Each call of the function `name` in `text` (which starts at `offset` of the whole text), also
 * in other expansions, but not in the argument of such a call.
 */
export function functionArguments(text: string, name: string, offset = 0): FunctionCall[] {
  const found: FunctionCall[] = [];
  const closes = referenceCloses(text);
  const head = new RegExp(FUNCTION_HEAD_PATTERN, "y");
  // Calls nest as deep as the text: an explicit stack of the bodies to read, not the call stack,
  // each read by its place in the text, never copied.
  const pending: Expansion[] = [{ start: 0, end: text.length }];
  for (let range = pending.pop(); range !== undefined; range = pending.pop()) {
    const inner: Expansion[] = [];
    for (const { start, end } of expansionsIn(text, closes, range)) {
      head.lastIndex = start;
      const written = head.exec(text);
      const call = { start: offset + start, end: offset + end };
      if (written?.[1] === name && head.lastIndex <= end) {
        found.push({ start: call.start + written[0].length, end: call.end - 1, call });
      } else {
        inner.push({ start: start + 2, end: end - 1 });
      }
    }
    pending.push(...inner.reverse());
  }
  return found.sort((a, b) => a.call.start - b.call.start);
}

/**
 * The functions whose value is one of their arguments, by the first argument that can be it:
 * `$(if COND,THEN,ELSE)` gives THEN or ELSE, `$(or A,B)` the first that is not empty, `$(and A,B)`
 * the last. `$(strip TEXT)` gives its one argument (commas included) with the blanks between
 * words made one, which the shell splits the same way. `$(foreach VAR,LIST,TEXT)` gives TEXT once
 * per item, so TEXT is a command line where it is written, as each copy is. The command of
 * `$(shell …)` is a script of its own (command-reads.ts); any other function (`$(call …)`,
 * `$(subst …)`) computes a new text: its template is a value read where it is set.
 */
const VALUE_ARGUMENTS: ReadonlyMap<string, number> = new Map([
  ["if", 1],
  ["or", 0],
  ["and", 0],
  ["foreach", 2],
]);
const WHOLE_TEXT_FUNCTIONS: ReadonlySet<string> = new Set(["strip"]);
/**
 * The head of a function call: `$(`, the function's name and the blanks after it. GNU make names
 * some functions with a hyphen (`filter-out`).
 */
export const FUNCTION_HEAD_PATTERN = "\\$[({]([a-z]+(?:-[a-z]+)*)[ \\t]+";
const FUNCTION_HEAD_RE = new RegExp(`^${FUNCTION_HEAD_PATTERN}`);
/** The function whose argument make reads as Makefile text (make-evaluations.ts). */
export const EVAL = "eval";
/** The function whose argument make runs in a shell: an embedded script (command-reads.ts). */
export const SHELL_FUNCTION = "shell";
const OPENING: ReadonlySet<string> = new Set(["(", "{"]);
const CLOSINGS: ReadonlySet<string> = new Set([")", "}"]);

/** An argument of a function call, as written, and where it starts in the whole text. */
interface Argument {
  readonly text: string;
  readonly start: number;
}

/** The arguments of a call between `start` and `end`, split at commas outside parentheses. */
function callArguments(text: string, start: number, end: number): Argument[] {
  const found: Argument[] = [];
  let argumentStart = start;
  let depth = 0;
  for (let index = start; index < end; index++) {
    const char = text[index] as string;
    depth += OPENING.has(char) ? 1 : CLOSINGS.has(char) ? -1 : 0;
    if (char === ARGUMENT_SEPARATOR && depth === 0) {
      found.push({ text: text.slice(argumentStart, index), start: argumentStart });
      argumentStart = index + 1;
    }
  }
  return [...found, { text: text.slice(argumentStart, end), start: argumentStart }];
}

/** The arguments of the expansion that can be its value, or none for another expansion. */
function valueArguments(text: string, { start, end }: Expansion): Argument[] {
  const head = FUNCTION_HEAD_RE.exec(text.slice(start, end));
  const name = head?.[1] ?? "";
  const first = VALUE_ARGUMENTS.get(name);
  const argumentStart = start + (head?.[0].length ?? 0);
  if (WHOLE_TEXT_FUNCTIONS.has(name)) {
    return [{ text: text.slice(argumentStart, end - 1), start: argumentStart }];
  }
  return first === undefined ? [] : callArguments(text, argumentStart, end - 1).slice(first);
}

/**
 * The arguments of an expansion that the tool reads: the value arguments, and the command of
 * `$(shell …)`, whose script holds calls of its own.
 */
function readArguments(text: string, expansion: Expansion): Argument[] {
  const head = FUNCTION_HEAD_RE.exec(text.slice(expansion.start, expansion.end));
  if (head?.[1] !== SHELL_FUNCTION) {
    return valueArguments(text, expansion);
  }
  const start = expansion.start + head[0].length;
  return [{ text: text.slice(start, expansion.end - 1), start }];
}

/** Whether an expansion calls a function whose value the tool does not read. */
function isUnreadCall(text: string, { start, end }: Expansion): boolean {
  const name = FUNCTION_HEAD_RE.exec(text.slice(start, end))?.[1];
  const isRead =
    VALUE_ARGUMENTS.has(name ?? "") ||
    WHOLE_TEXT_FUNCTIONS.has(name ?? "") ||
    name === SHELL_FUNCTION;
  return name !== undefined && !isRead;
}

/**
 * How deep the value arguments of nested calls are read (`$(if a,$(if b,…))`). A call nested
 * deeper is not read, like a call of a function whose value the tool does not read: it is
 * reported when it names an old package. The bound keeps both the stack and the work of a
 * crafted file of thousands of nested calls small; real Makefiles nest a few levels.
 */
const MAX_CALL_DEPTH = 16;

/** A call of a function that computes a new text, as written, and where it starts. */
export interface UnreadCall {
  readonly written: string;
  readonly start: number;
}

/**
 * The calls of functions that compute a new text in `text` (which starts at `offset` of the whole
 * text), also in the value arguments of other calls: their arguments are not read.
 */
function unreadCalls(text: string, offset = 0, depth = 0): UnreadCall[] {
  return expansionsOf(text).flatMap((expansion) => {
    const call = {
      written: text.slice(expansion.start, expansion.end),
      start: offset + expansion.start,
    };
    if (depth >= MAX_CALL_DEPTH) {
      return [call];
    }
    const own = isUnreadCall(text, expansion) ? [call] : [];
    const nested = readArguments(text, expansion).flatMap((argument) =>
      unreadCalls(argument.text, offset + argument.start, depth + 1),
    );
    return [...own, ...nested];
  });
}

/**
 * Where the value arguments of the function calls of `text` (which starts at `offset` of the
 * whole text) are, also those of calls nested in such an argument, as far as they are read.
 */
function valueArgumentRanges(text: string, offset: number, depth: number): TextRange[] {
  if (depth >= MAX_CALL_DEPTH) {
    return [];
  }
  return expansionsOf(text)
    .flatMap((expansion) => valueArguments(text, expansion))
    .flatMap((argument) => [
      { start: offset + argument.start, end: offset + argument.start + argument.text.length },
      ...valueArgumentRanges(argument.text, offset + argument.start, depth + 1),
    ]);
}

/**
 * The commands in the value arguments of the function calls of `text`, also of calls nested in
 * such an argument. Each argument is a command line where it is written, read by the shared
 * lexer (make-commands.ts), with its own references as holes.
 */
export const functionCommands = (text: string): ShellCommand[] =>
  makeCommands(makeText(text), valueArgumentRanges(text, 0, 0));

/**
 * A call of a function that computes a new text from arguments that name an old package
 * (`$(firstword npx openapi-typescript)`): the tool does not read what it gives, so it is reported.
 */
export const oldNameCalls = (text: string): UnreadCall[] =>
  unreadCalls(text).filter((call) => namesOriginalPackage(call.written));

/** The steps of the calls that `oldNameCalls` gives, each at the offset of its call. */
export const unreadCallFindings = (
  calls: readonly UnreadCall[],
  locate: (offset: number) => string,
): Finding[] =>
  calls.map(({ written, start }) => ({
    offset: start,
    manualStep: { kind: "old-name-in-command", location: locate(start), word: written },
  }));
