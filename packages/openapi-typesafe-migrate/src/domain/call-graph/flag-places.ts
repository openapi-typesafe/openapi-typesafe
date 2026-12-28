import { GENERATOR_VALUE_OPTIONS } from "../generator-options.js";
import { FLAG_RENAMES, LONG_OPTION_RENAMES } from "../package-names.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import type { WordPart } from "../shell-lexer/word-parts.js";
import { expandsWord } from "../shell-policy/caller-arguments.js";
import { mayExpand } from "./word-reading.js";

/**
 * Whether a word the tool does not see may be an old flag of the generator (docs/architecture/
 * migrate-call-graph.md, "Flag places"): the one rule for the generator's parameters, their
 * copies, the open words of seen callers and the words of text lines. A word needs a step only
 * where all three hold: its own literal parts do not rule a flag out (`x$1`, `"specs/$1.yaml"`),
 * it stands where the generator takes a flag (not its spec, not the value of an option that
 * takes one), and its command is known to run the generator (script-findings.ts).
 * An old flag the tool sees is not asked: it keeps its treatment wherever it stands.
 */

const OPTION_PREFIX = "-";
/** The spellings of the old generator's flags the tool renames, short, long and camelCase. */
const OLD_FLAG_SPELLINGS: readonly string[] = [
  ...FLAG_RENAMES.keys(),
  ...[...LONG_OPTION_RENAMES.keys()].filter((name) => name.startsWith(OPTION_PREFIX)),
];

/** The text of a word as literal runs and expansions, in order: `"$d/a.json"` is $, "/a.json". */
function literalRuns(text: string, parts: readonly WordPart[]): (string | undefined)[] {
  return parts.flatMap((part) => partRuns(text, part));
}

/** The literal runs and expansions of one part (above). */
function partRuns(text: string, part: WordPart): (string | undefined)[] {
  switch (part.kind) {
    case "literal":
      return [text.slice(part.span.start, part.span.end)];
    case "escape":
      return [text.slice(part.span.start + 1, part.span.end)];
    case "single-quoted":
      return part.holes.length === 0 ? [text.slice(part.body.start, part.body.end)] : [undefined];
    case "double-quoted":
      return literalRuns(text, part.parts);
    case "param":
    case "hole":
    case "subst":
    case "arith":
    case "backquote":
    case "array-list":
      return [undefined];
  }
}

/**
 * Whether a word may give the generator an old flag the tool does not see, by its own parts: it
 * expands, and its literal start, if it has one, may begin an old flag. A literal `/` or file
 * extension after an expansion rules nothing out: `"$1/x.yaml"` gives `--redoc=c/x.yaml` where a
 * caller passes `--redoc=c`, and any old flag may be spelled `--name=value`.
 */
export function mayHoldUnseenFlag(text: string, parts: readonly WordPart[]): boolean {
  if (!mayExpand(parts)) {
    return false;
  }
  const [first] = literalRuns(text, parts).filter((run) => run !== "");
  return first === undefined || mayBeginFlag(first);
}

/** Whether a word's literal start may begin an old flag: a prefix of one, or one and more. */
export const mayBeginFlag = (start: string): boolean =>
  OLD_FLAG_SPELLINGS.some((flag) => flag.startsWith(start) || start.startsWith(flag));

/** The text of a word before the first part the shell expands or a runner fills. */
const LITERAL_START_RE = /^[^$`{]*/;

/** Whether a word read after quote removal is written whole, or may expand to an old flag. */
export const mayHideFlag = (value: string): boolean =>
  !expandsWord(value) || mayBeginFlag(LITERAL_START_RE.exec(value)?.[0] ?? "");

/**
 * Whether a variable's value, set in the text the tool reads, may be an old flag where a word
 * gives it whole: a literal value only where it starts with `-`, any other by its parts (above).
 */
export function valueMayBeFlag(text: string, parts: readonly WordPart[]): boolean {
  if (mayExpand(parts)) {
    return mayHoldUnseenFlag(text, parts);
  }
  return literalRuns(text, parts).join("").startsWith(OPTION_PREFIX);
}

/** Whether the word at `index` is the value of an option of the generator before it (`-o x`). */
export function isOptionValue(command: Invocation, index: number, from: number): boolean {
  const before = command.words[index - 1];
  return index > from && before !== undefined && GENERATOR_VALUE_OPTIONS.has(before.value);
}

/** The indexes of the words after the program at `from` that are no option and no value. */
function positionalWords(command: Invocation, from: number): number[] {
  return command.words.flatMap((word, index) =>
    index >= from && !word.value.startsWith(OPTION_PREFIX) && !isOptionValue(command, index, from)
      ? [index]
      : [],
  );
}

/**
 * The index of the generator's spec: its one literal positional word where it writes one, else
 * its first positional word. Undefined where it has none.
 */
function specIndex(command: Invocation, from: number): number | undefined {
  const positional = positionalWords(command, from);
  const isLiteral = (index: number) => !mayExpand(command.lexed[index]?.parts ?? []);
  return positional.find(isLiteral) ?? positional[0];
}

/**
 * How many of the words a runner appends after a generator command's own are values, not flags:
 * the value of an option the command ends with (`… --redoc`), and the spec where it writes none.
 */
export function appendedValueWords(command: Invocation, from: number): number {
  const optionValues = isOptionValue(command, command.words.length, from) ? 1 : 0;
  const specs = specIndex(command, from) === undefined ? 1 : 0;
  return optionValues + specs;
}

const END_OF_OPTIONS = "--";

/**
 * Whether a literal `--` stands between the program at `from` and the word at `index`: the
 * generator's parser (yargs-parser) reads every word after it as a positional.
 */
function isAfterEndOfOptions(command: Invocation, index: number, from: number): boolean {
  for (let at = from; at < index; at += 1) {
    const isLiteral = !mayExpand(command.lexed[at]?.parts ?? []);
    if (isLiteral && command.words[at]?.value === END_OF_OPTIONS) {
      return true;
    }
  }
  return false;
}

/**
 * Whether one field at `index` of a generator command stands where the generator takes a flag:
 * not the value of an option that takes one, not the spec, and not after `--`.
 */
export function isFlagPlace(command: Invocation, index: number, from: number): boolean {
  return (
    !isOptionValue(command, index, from) &&
    specIndex(command, from) !== index &&
    !isAfterEndOfOptions(command, index, from)
  );
}

/**
 * Whether a word of a generator command that reads its body's parameters may give the generator
 * an old flag the tool does not see (above). A word of many fields (`"$@"`, `$1` unquoted) may
 * stand anywhere; one field stands at its own place.
 */
export function mayGiveFlag(
  command: Invocation,
  place: { readonly index: number; readonly from: number; readonly isOneField: boolean },
): boolean {
  const { index, from, isOneField } = place;
  const parts = command.lexed[index]?.parts ?? [];
  if (!mayHoldUnseenFlag(command.script.text, parts)) {
    return false;
  }
  // After a literal `--` the generator reads every word as a positional, whatever it holds.
  if (isAfterEndOfOptions(command, index, from)) {
    return false;
  }
  return !isOneField || isFlagPlace(command, index, from);
}
