import { appendAll } from "./list-append.js";
import { dollarIn, type TextRange } from "./make-line-text.js";
import { referenceCloses } from "./make-reference-closes.js";
import { makeCommands } from "./make-scripts/make-commands.js";
import { makeText } from "./make-scripts/make-text.js";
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
const ARGUMENT_SEPARATOR = ",";

/** A make expansion: where its `$` is and where it ends. */
export interface Expansion {
  readonly start: number;
  readonly end: number;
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

/** A call of a function: where its argument text is, and where the whole call is. */
export interface FunctionCall extends TextRange {
  readonly call: TextRange;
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
    appendAll(pending, inner.reverse());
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

/** Whether the tool reads the value of a call of the function `name` from its arguments. */
export const isValueFunction = (name: string): boolean =>
  VALUE_ARGUMENTS.has(name) || WHOLE_TEXT_FUNCTIONS.has(name);

/**
 * Whether a hole of `text` is a call of a function whose arguments the tool reads as command lines
 * of their own (functionCommands): a script that holds it may hold it short (short-holes.ts).
 */
export const isReadCall =
  (text: string) =>
  (hole: { readonly span: Expansion }): boolean =>
    isValueFunction(calledFunction(text, hole.span)?.name ?? "");

/**
 * The head of a function call: `$(`, the function's name and the blanks after it. GNU make names
 * some functions with a hyphen (`filter-out`).
 */
export const FUNCTION_HEAD_PATTERN = "\\$[({]([a-z]+(?:-[a-z]+)*)[ \\t]+";
/** The function whose argument make reads as Makefile text (make-evaluations.ts). */
export const EVAL = "eval";
/** The function whose argument make runs in a shell: an embedded script (command-reads.ts). */
export const SHELL_FUNCTION = "shell";
/**
 * The functions that print their argument and give an empty text (round 21): their text is no
 * command, but make expands the calls inside it first (`$(info $(shell …))`).
 */
export const PRINT_FUNCTIONS: ReadonlySet<string> = new Set(["info", "warning", "error"]);
const OPENING: ReadonlySet<string> = new Set(["(", "{"]);
const CLOSINGS: ReadonlySet<string> = new Set([")", "}"]);

/**
 * An argument of a function call: where it is in the whole text. It is read by its place,
 * never copied, so calls nested to any depth cost the length of the text.
 */
type Argument = Expansion;

/**
 * The arguments of a call between `start` and `end`, split at commas outside parentheses. The
 * expansions inside it (`closes`, of the whole text) are passed over at once: their commas and
 * parentheses are their own.
 */
function callArguments(
  text: string,
  { start, end }: Expansion,
  closes: ReadonlyMap<number, number>,
): Argument[] {
  const found: Argument[] = [];
  let argumentStart = start;
  let depth = 0;
  for (let index = start; index < end; index++) {
    const char = text[index] as string;
    const close = char === DOLLAR ? closes.get(index + 1) : undefined;
    if (close !== undefined && close <= end) {
      index = close - 1;
      continue;
    }
    depth += OPENING.has(char) ? 1 : CLOSINGS.has(char) ? -1 : 0;
    if (char === ARGUMENT_SEPARATOR && depth === 0) {
      found.push({ start: argumentStart, end: index });
      argumentStart = index + 1;
    }
  }
  return [...found, { start: argumentStart, end }];
}

/** The name of the function an expansion calls, and where its arguments start; or undefined. */
export function calledFunction(text: string, { start, end }: Expansion) {
  const head = new RegExp(FUNCTION_HEAD_PATTERN, "y");
  head.lastIndex = start;
  const name = head.exec(text)?.[1];
  return name === undefined || head.lastIndex > end
    ? undefined
    : { name, argumentStart: head.lastIndex };
}

/**
 * The functions whose value is one of their arguments as make gives it, not a text built from
 * them, and how their arguments give it: `$(foreach …)` repeats its text, so it is not one of
 * them. `$(strip …)` gives its one argument (WHOLE_TEXT_FUNCTIONS).
 */
const CHOICE_READERS: ReadonlyMap<
  string,
  (found: readonly Argument[], plainOf: PlainOf) => CallChoices
> = new Map([
  ["if", ifChoices],
  ["or", orChoices],
  ["and", andChoices],
]);

/**
 * The arguments a call may give: `found`, or nothing unless `isDecided`, when make gives one
 * of them for certain (a plain condition of `$(if …)`, plain arguments of `$(or …)` and
 * `$(and …)`, and `$(strip …)`, which gives its one argument with its blanks made one and none
 * at its ends: `isStripped`).
 */
export interface CallChoices {
  readonly found: readonly Expansion[];
  readonly isDecided: boolean;
  readonly isStripped: boolean;
}

/**
 * Where the arguments that can be the value of a call of a choice function (CHOICE_READERS,
 * `strip`) are in `text`, or undefined for another expansion. `closes` are those of the whole
 * text.
 */
export function choiceArguments(
  text: string,
  expansion: Expansion,
  closes: ReadonlyMap<number, number> = referenceCloses(text),
): CallChoices | undefined {
  const called = calledFunction(text, expansion);
  if (called !== undefined && WHOLE_TEXT_FUNCTIONS.has(called.name)) {
    const found = valueArguments(text, expansion, closes);
    return { found, isDecided: true, isStripped: true };
  }
  const read = called === undefined ? undefined : CHOICE_READERS.get(called.name);
  if (called === undefined || read === undefined) {
    return undefined;
  }
  const body = { start: called.argumentStart, end: expansion.end - 1 };
  return read(callArguments(text, body, closes), (argument) => plainText(text, argument));
}

/** An escaped dollar (`$$`), which make gives as a `$`: plain text, no reference. */
const ESCAPED_DOLLAR = "$$";

/**
 * The text an argument gives where make reads it with no reference in it, or undefined. GNU
 * make 4.4 (8.4) strips a condition and the arguments of `or` and `and` before it tests them.
 */
function plainText(text: string, argument: Argument): string | undefined {
  const written = text.slice(argument.start, argument.end);
  const unescaped = written.replaceAll(ESCAPED_DOLLAR, "");
  return unescaped.includes(DOLLAR) ? undefined : written.replaceAll(ESCAPED_DOLLAR, DOLLAR);
}

/** The text of a plain argument, or undefined for one with a reference. */
type PlainOf = (argument: Argument) => string | undefined;

const decided = (found: readonly Argument[]): CallChoices => ({
  found,
  isDecided: true,
  isStripped: false,
});
const undecided = (found: readonly Argument[]): CallChoices => ({
  found,
  isDecided: false,
  isStripped: false,
});

/**
 * `$(if COND,THEN,ELSE)`: a plain condition decides it (true when not blank): THEN, or ELSE
 * (none when it has none); a computed one gives either.
 */
function ifChoices([condition, ...rest]: readonly Argument[], plainOf: PlainOf): CallChoices {
  const [then, otherwise] = rest;
  const written = condition === undefined ? undefined : plainOf(condition);
  if (written === undefined) {
    return undecided(rest);
  }
  const chosen = written.trim() === "" ? otherwise : then;
  return decided(chosen === undefined ? [] : [chosen]);
}

/**
 * `$(or A,B,…)`: the first argument that is not blank. Plain blank arguments are passed over,
 * a plain one with text is the value; from the first computed one on, any may be.
 */
function orChoices(found: readonly Argument[], plainOf: PlainOf): CallChoices {
  for (const [index, argument] of found.entries()) {
    const written = plainOf(argument);
    if (written === undefined) {
      return undecided(found.slice(index));
    }
    if (written.trim() !== "") {
      return decided([argument]);
    }
  }
  return decided([]);
}

/**
 * `$(and A,…,Z)`: nothing when an argument is blank, else the last. A plain blank argument
 * before any computed one decides nothing; plain ones with text decide the last.
 */
function andChoices(found: readonly Argument[], plainOf: PlainOf): CallChoices {
  const last = found.at(-1);
  const texts = found.map(plainOf);
  const firstComputed = texts.indexOf(undefined);
  const before = firstComputed === -1 ? texts : texts.slice(0, firstComputed);
  if (before.some((written) => written?.trim() === "") || last === undefined) {
    return decided([]);
  }
  return firstComputed === -1 ? decided([last]) : undecided([last]);
}

/** The arguments of the expansion that can be its value, or none for another expansion. */
export function valueArguments(
  text: string,
  expansion: Expansion,
  closes: ReadonlyMap<number, number>,
): Argument[] {
  const called = calledFunction(text, expansion);
  const name = called?.name ?? "";
  const body = { start: called?.argumentStart ?? expansion.start, end: expansion.end - 1 };
  if (WHOLE_TEXT_FUNCTIONS.has(name)) {
    return [body];
  }
  const first = VALUE_ARGUMENTS.get(name);
  return first === undefined ? [] : callArguments(text, body, closes).slice(first);
}

/**
 * Where the value arguments of the function calls of `text` are, also those of calls nested in
 * such an argument, in the order they are written; walked as `unreadCalls` is.
 */
function valueArgumentRanges(text: string): TextRange[] {
  const closes = referenceCloses(text);
  const argumentsOf = (expansions: readonly Expansion[]): Argument[] =>
    expansions.flatMap((expansion) => valueArguments(text, expansion, closes));
  const found: TextRange[] = [];
  const pending = argumentsOf(expansionsIn(text, closes, { start: 0, end: text.length }));
  pending.reverse();
  for (let argument = pending.pop(); argument !== undefined; argument = pending.pop()) {
    const nested = expansionsIn(text, closes, argument);
    if (!isOneReadCall(text, argument, nested)) {
      found.push(argument);
    }
    appendAll(pending, argumentsOf(nested).reverse());
  }
  return found;
}

/**
 * Whether an argument is one call with only blanks around it whose own arguments are read as
 * command lines (`$(if a,$(if b,…))`): its line is one word, that call's value, which those
 * arguments are. Reading it as a line again would carry the nested text once per level.
 */
function isOneReadCall(text: string, argument: Argument, nested: readonly Expansion[]): boolean {
  const [only, ...others] = nested;
  return (
    only !== undefined &&
    others.length === 0 &&
    isReadCall(text)({ span: only }) &&
    text.slice(argument.start, only.start).trim() === "" &&
    text.slice(only.end, argument.end).trim() === ""
  );
}

/**
 * The commands in the value arguments of the function calls of `text`, also of calls nested in
 * such an argument. Each argument is a command line where it is written, read by the shared
 * lexer (make-commands.ts), with its own references as holes.
 * A nested call of a function whose arguments are read so is held short there (short-holes.ts):
 * its text is read once, as its own arguments, not once per level of a nest.
 */
export const functionCommands = (text: string): ShellCommand[] =>
  makeCommands(makeText(text), valueArgumentRanges(text), isReadCall(text));
