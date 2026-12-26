import type { Finding, Locate } from "./argument-findings.js";
import { keptInSpans } from "./linked-renames.js";
import { passedFlags, splitFields } from "./shell-policy/caller-arguments.js";
import type { Span } from "./source/span.js";

/**
 * A make variable whose value runs the generator with `$(1)` and the `$(call NAME,…)` that pass
 * it words are one group (ADR-048, "Groups of linked renames"): a call that passes an old flag
 * keeps the old name in the variable's value, and the call gets a step that names both. A call
 * whose words make computes (`$(call run,$(F))`) is only a possible break: the value's own step
 * says what to check.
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

/** A read of a joined Makefile: its text, places, and whether an offset is in this read. */
export interface CallRead {
  readonly text: string;
  readonly locate: Locate;
  readonly isHere: (offset: number) => boolean;
}

/**
 * The findings of a Makefile read with each variable that a call passes old flags kept (above),
 * and a step at each such call of this read.
 */
export function makeCallGroups(findings: readonly Finding[], file: CallRead): Finding[] {
  const { text, locate } = file;
  let decided: Finding[] = [...findings];
  // Only a call that passes an old flag is read further: most pass none, so the cost stays one
  // scan of the text.
  for (const call of makeCalls(text)) {
    const passed = passedFlags(splitFields(call.arguments.split(ARGUMENT_SEPARATOR)));
    const spans = passed.items.length === 0 ? [] : definitionSpans(text, call.name);
    if (!decided.some((finding) => isRenameIn(finding, spans))) {
      continue;
    }
    const location = locate(call.start);
    const keptAt = locate(spans[0]?.start ?? 0);
    decided = keptInSpans(decided, { text, spans }, { location, flags: passed.items });
    const manualStep = { kind: "caller-arguments", location, flags: passed.items, keptAt } as const;
    decided.push(...(file.isHere(call.start) ? [{ offset: call.start, manualStep }] : []));
  }
  return decided;
}

/** Whether a finding renames the generator's name in one of the spans. */
const isRenameIn = ({ change, offset }: Finding, spans: readonly Span[]): boolean =>
  change?.kind === "command-renamed" &&
  spans.some(({ start, end }) => start <= offset && offset < end);
