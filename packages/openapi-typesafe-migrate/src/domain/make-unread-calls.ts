import type { Finding } from "./argument-findings.js";
import {
  calledFunction,
  type Expansion,
  expansionsIn,
  isValueFunction,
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
  return called?.name === SHELL_FUNCTION
    ? [{ start: called.argumentStart, end: expansion.end - 1 }]
    : valueArguments(text, expansion, closes);
}

/** Whether an expansion calls a function whose value the tool does not read. */
function isUnreadCall(text: string, expansion: Expansion): boolean {
  const name = calledFunction(text, expansion)?.name;
  const isRead = isValueFunction(name ?? "") || name === SHELL_FUNCTION;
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
    pending.push(...nested.reverse());
  }
  return found;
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
