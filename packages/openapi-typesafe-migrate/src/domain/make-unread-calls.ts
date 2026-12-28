import type { Finding } from "./argument-findings.js";
import { appendAll } from "./list-append.js";
import {
  calledFunction,
  type Expansion,
  expansionsIn,
  isValueFunction,
  PRINT_FUNCTIONS,
  SHELL_FUNCTION,
  valueArguments,
} from "./make-expansions.js";
import { referenceCloses } from "./make-reference-closes.js";
import { namesOriginalPackage } from "./package-names.js";

/**
 * The calls in a Makefile text of functions that compute a new text from their arguments
 * (`$(firstword …)`, `$(call …)`): the tool does not read what they give, so a call that names
 * an old package is reported (make-expansions.ts).
 */

/**
 * The arguments of an expansion that the tool reads: the value arguments, and the command of
 * `$(shell …)`, whose script holds calls of its own.
 */
function readArguments(
  text: string,
  expansion: Expansion,
  closes: ReadonlyMap<number, number>,
): Expansion[] {
  const called = calledFunction(text, expansion);
  return called !== undefined && isWholeTextCall(called.name)
    ? [{ start: called.argumentStart, end: expansion.end - 1 }]
    : valueArguments(text, expansion, closes);
}

/** A function whose whole argument is one text: a script, or what make prints. */
const isWholeTextCall = (name: string): boolean =>
  name === SHELL_FUNCTION || PRINT_FUNCTIONS.has(name);

/** Whether an expansion calls a function whose value the tool does not read. */
function isUnreadCall(text: string, expansion: Expansion): boolean {
  const name = calledFunction(text, expansion)?.name;
  const isRead = isValueFunction(name ?? "") || isWholeTextCall(name ?? "");
  return name !== undefined && !isRead;
}

/** A call of a function that computes a new text, as written, and where it starts. */
export interface UnreadCall {
  readonly written: string;
  readonly start: number;
}

/**
 * The calls of functions that compute a new text in `text`, also in the arguments the tool
 * reads of other calls (`readArguments`), in the order they are written. The text is parsed
 * once (its closes) and its tree of calls is walked with an explicit stack: calls nested to any
 * depth cost the length of the text, not the call stack.
 */
function unreadCalls(text: string): UnreadCall[] {
  const closes = referenceCloses(text);
  const found: UnreadCall[] = [];
  const pending = expansionsIn(text, closes, { start: 0, end: text.length }).reverse();
  for (let expansion = pending.pop(); expansion !== undefined; expansion = pending.pop()) {
    if (isUnreadCall(text, expansion)) {
      found.push({ written: text.slice(expansion.start, expansion.end), start: expansion.start });
    }
    const nested = readArguments(text, expansion, closes).flatMap((argument) =>
      expansionsIn(text, closes, argument),
    );
    appendAll(pending, nested.reverse());
  }
  return found;
}

const BLANK = " ";

/** The argument of a call of a print function (`$(info …)`), or undefined for other calls. */
function printedArgument(text: string, expansion: Expansion): Expansion | undefined {
  const called = calledFunction(text, expansion);
  return called !== undefined && PRINT_FUNCTIONS.has(called.name)
    ? { start: called.argumentStart, end: expansion.end - 1 }
    : undefined;
}

/**
 * A Makefile text with what its print functions print (`$(info openapi-typescript is gone)`)
 * blanked, its offsets kept (round 21): that text is no command. The calls inside it, which make
 * expands first (`$(info $(shell …))`), are kept. The tree of calls is walked as in unreadCalls.
 */
export function withoutPrintedText(text: string): string {
  const closes = referenceCloses(text);
  const chars = text.split("");
  const pending = expansionsIn(text, closes, { start: 0, end: text.length });
  for (let expansion = pending.pop(); expansion !== undefined; expansion = pending.pop()) {
    const printed = printedArgument(text, expansion);
    const nested = (
      printed === undefined ? readArguments(text, expansion, closes) : [printed]
    ).flatMap((argument) => expansionsIn(text, closes, argument));
    if (printed !== undefined) {
      blankOutside(chars, printed, nested);
    }
    appendAll(pending, nested);
  }
  return chars.join("");
}

/**
 * Blanks the characters of `span` but its line breaks and the expansions in it (in order). Each
 * character is visited once by the call that holds it, so the walk stays linear at any depth.
 */
function blankOutside(chars: string[], span: Expansion, inside: readonly Expansion[]): void {
  const closes = new Map(inside.map(({ start, end }) => [start, end]));
  for (let at = span.start; at < span.end; at++) {
    const close = closes.get(at);
    if (close !== undefined) {
      at = close - 1;
    } else if (chars[at] !== "\n") {
      chars[at] = BLANK;
    }
  }
}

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
