import { passedFlags, splitFields } from "./shell-policy/caller-arguments.js";
import type { Span } from "./source/span.js";

/**
 * Where a Makefile's text calls a variable with old flags, and where it sets a variable: the
 * text reads of the call groups (make-call-groups.ts), read once per text (make-text-index.ts).
 */

/** The name after `$(call ` or `${call `, up to the first comma. */
const CALL_RE = /\$([({])call[ \t]+([^,)}\s]+)[ \t]*,/g;
const CLOSERS: Readonly<Record<string, string>> = { "(": ")", "{": "}" };
const ARGUMENT_SEPARATOR = ",";
const DEFINE = "define";
const END_DEFINE = "endef";
const CONTINUATION = "\\";
/** The prefix of a recipe line, which is shell text, not a make assignment. */
const RECIPE_PREFIX = "\t";
/** The assignment operators of make, longest first. */
const ASSIGNMENTS = [":::=", "::=", ":=", "?=", "+=", "!=", "="];
/** The words before a variable's name that keep its line an assignment. */
const ASSIGNMENT_PREFIXES: ReadonlySet<string> = new Set(["override", "export"]);
const BLANKS_RE = /\s+/;

/** A call of a variable: its name, where it starts, and its arguments as written. */
interface MakeCall {
  readonly name: string;
  readonly start: number;
  readonly arguments: string;
}

/** The text of a call's arguments, from `from` to the closer of its opener; one pass. */
function argumentsFrom(text: string, from: number, opener: string): string {
  const closer = CLOSERS[opener] ?? ")";
  let depth = 1;
  for (let at = from; at < text.length; at += 1) {
    const character = text[at];
    depth += character === opener ? 1 : character === closer ? -1 : 0;
    if (depth === 0) {
      return text.slice(from, at);
    }
  }
  return text.slice(from);
}

/** The `$(call …)` of a text. */
function makeCalls(text: string): MakeCall[] {
  return [...text.matchAll(CALL_RE)].map((match) => ({
    name: match[2] ?? "",
    start: match.index,
    arguments: argumentsFrom(text, match.index + match[0].length, match[1] ?? "("),
  }));
}

/** Whether a line assigns the variable `name` (`name = …`, `override name := …`). */
function assigns(line: string, name: string): boolean {
  const words = line.trimStart().split(BLANKS_RE);
  const at = ASSIGNMENT_PREFIXES.has(words[0] ?? "") ? 1 : 0;
  const rest = words.slice(at).join(" ");
  if (!rest.startsWith(name)) {
    return false;
  }
  const after = rest.slice(name.length).trimStart();
  return ASSIGNMENTS.some((operator) => after.startsWith(operator));
}

/**
 * The spans of the lines that set the variable `name`: its assignments, with the lines a
 * trailing backslash continues them on, and its `define` blocks.
 */
export function definitionSpans(text: string, name: string): Span[] {
  const spans: Span[] = [];
  let start = 0;
  let block: number | undefined;
  let continued: { start: number; end: number } | undefined;
  for (const line of text.split("\n")) {
    const words = line.trim().split(BLANKS_RE);
    if (continued !== undefined) {
      continued.end = start + line.length;
      continued = line.endsWith(CONTINUATION) ? continued : undefined;
    } else if (block === undefined && words[0] === DEFINE && words[1] === name) {
      block = start;
    } else if (block !== undefined && words[0] === END_DEFINE) {
      spans.push({ start: block, end: start + line.length });
      block = undefined;
    } else if (block === undefined && !line.startsWith(RECIPE_PREFIX) && assigns(line, name)) {
      const span = { start, end: start + line.length };
      spans.push(span);
      continued = line.endsWith(CONTINUATION) ? span : undefined;
    }
    start += line.length + 1;
  }
  return spans;
}

/** A `$(call …)` that passes old flags: where it starts, the flags, and its variable's lines. */
export interface FlaggedCall {
  readonly start: number;
  readonly flags: readonly string[];
  readonly spans: readonly Span[];
}

/**
 * The calls of a text that pass old flags, with the lines that set the variable each calls.
 * Only such a call is read further: most pass none, so the cost stays one scan of the text.
 */
export function flaggedCalls(
  text: string,
  definitionsOf: (name: string) => readonly Span[],
): FlaggedCall[] {
  return makeCalls(text).flatMap((call) => {
    const passed = passedFlags(splitFields(call.arguments.split(ARGUMENT_SEPARATOR)));
    const flags = passed.items;
    return flags.length === 0
      ? []
      : [{ start: call.start, flags, spans: definitionsOf(call.name) }];
  });
}
