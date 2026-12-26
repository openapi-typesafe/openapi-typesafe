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

/** A name of a make variable as an assignment writes it; no operator character is in it. */
export const VARIABLE_NAME_RE = /^[A-Za-z_][\w.-]*/;

/** What a pass over a text knows of each variable: its spans, open continuations and blocks. */
interface DefinitionPass {
  readonly spans: Map<string, Span[]>;
  readonly continued: Map<string, Span & { end: number }>;
  readonly blocks: Map<string, number>;
}

/** The spans of `name` so far, which a pass adds to. */
function spansOf(pass: DefinitionPass, name: string): Span[] {
  const spans = pass.spans.get(name) ?? [];
  pass.spans.set(name, spans);
  return spans;
}

/** The names a line of a pass continues, opens a block of, or closes a block of (above). */
function blockAndContinuedNames(pass: DefinitionPass, line: string, start: number): Set<string> {
  const handled = new Set<string>();
  const words = line.trim().split(BLANKS_RE);
  for (const [name, span] of pass.continued) {
    span.end = start + line.length;
    handled.add(name);
    if (!line.endsWith(CONTINUATION)) {
      pass.continued.delete(name);
    }
  }
  const defined = words[1];
  if (words[0] === DEFINE && defined !== undefined && !handled.has(defined)) {
    pass.blocks.set(defined, pass.blocks.get(defined) ?? start);
    handled.add(defined);
  } else if (words[0] === END_DEFINE) {
    for (const [name, block] of pass.blocks) {
      spansOf(pass, name).push({ start: block, end: start + line.length });
      handled.add(name);
    }
    pass.blocks.clear();
  }
  return handled;
}

/**
 * The spans of every variable a text sets, by its name, in one pass: for each name the same as
 * `definitionSpans` gives, as long as the name is a `VARIABLE_NAME_RE`, the only names a line
 * assigns (a longer name would end in a name character, and no operator starts with one).
 */
export function allDefinitionSpans(text: string): ReadonlyMap<string, readonly Span[]> {
  const pass: DefinitionPass = { spans: new Map(), continued: new Map(), blocks: new Map() };
  let start = 0;
  for (const line of text.split("\n")) {
    const handled = blockAndContinuedNames(pass, line, start);
    const words = line.trimStart().split(BLANKS_RE);
    const rest = words.slice(ASSIGNMENT_PREFIXES.has(words[0] ?? "") ? 1 : 0).join(" ");
    const name = VARIABLE_NAME_RE.exec(rest)?.[0];
    const isFree = name !== undefined && !handled.has(name) && !pass.blocks.has(name);
    if (isFree && !line.startsWith(RECIPE_PREFIX) && assigns(line, name)) {
      const span = { start, end: start + line.length };
      spansOf(pass, name).push(span);
      if (line.endsWith(CONTINUATION)) {
        pass.continued.set(name, span);
      }
    }
    start += line.length + 1;
  }
  return pass.spans;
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
