import { mayBeginFlag, mayHideFlag } from "./call-graph/flag-places.js";
import type { JustValue } from "./just-concatenations.js";
import { expressionValue, type JustText, type NameLookup } from "./just-expression-values.js";
import { interpolationsOf, literalsBetween } from "./just-expressions.js";
import { appendAll } from "./list-append.js";

/**
 * The words that a just expression gives a call where no caller sets the names it reads
 * (call-graph/just-calls.ts): its value where the tool can evaluate it. A value just computes when
 * it runs is a word the tool does not see, with the flags its strings show, unless the start of
 * the value rules an old flag out (`justfile_directory() / "api"`).
 */

/** What an expression gives: its text, or what is known of a text just computes. */
export interface ExpressionWords {
  readonly text: JustText;
  /** The strings of an expression that just computes. */
  readonly strings: readonly string[];
  /** Whether the start of a computed text rules an old flag out. */
  readonly isFlagRuledOut: boolean;
}

/** A computed text, written as an expansion: the tool reads both as a word it does not see. */
const COMPUTED = "$()";
/** A computed text that is no flag: a path. */
const COMPUTED_PATH = "/";
/** The first operand of an expression: a name, or a function called with nothing. */
const FIRST_NAME_RE = /^[\s(]*([A-Za-z_][A-Za-z0-9_-]*)[ \t]*(\([ \t]*\))?/;
/** What follows a name that is an operand: the end, a closing parenthesis or an operator. */
const JOIN_RE = /^[ \t]*(?:$|[+/)])/;
/** just's functions that give a path or a fixed word of the machine, never a flag. */
const FLAGLESS_FUNCTIONS: ReadonlySet<string> = new Set([
  ...["justfile", "justfile_directory", "invocation_directory", "invocation_directory_native"],
  ...["source_file", "source_directory", "module_file", "module_directory", "just_executable"],
  ...["home_directory", "cache_directory", "config_directory", "config_local_directory"],
  ...["data_directory", "data_local_directory", "executable_directory", "runtime_directory"],
  ...["arch", "os", "os_family", "num_cpus", "just_pid", "uuid", "is_dependency"],
]);

/** What is known of the names an expression reads. */
export interface NameFacts {
  readonly textOf: NameLookup;
  /** Whether the start of a name's computed text rules an old flag out. */
  readonly isRuledOut: (name: string) => boolean;
}

/** Whether an expression's start rules an old flag out, or the name that says so. */
export type ExpressionStart = boolean | { readonly name: string };

/** Whether a known text gives no old flag at its start. */
export const isFlaglessText = (text: string): boolean => text !== "" && !mayBeginFlag(text);

/** What the start of an expression says of its value (above). */
export function expressionStart(text: string, value: JustValue): ExpressionStart {
  const written = text.slice(value.start, value.end);
  const [literal] = value.literals;
  const start = value.start + (written.length - written.trimStart().length);
  if (literal?.start === start) {
    return literal.kind === "string" && isFlaglessText(literal.content);
  }
  const [, name, call] = FIRST_NAME_RE.exec(written) ?? [];
  if (name === undefined || call !== undefined) {
    return name !== undefined && FLAGLESS_FUNCTIONS.has(name);
  }
  // Any other call or an `if` gives a text of its own, whatever its first name is.
  const isOperand = JOIN_RE.test(written.slice(written.indexOf(name) + name.length));
  return isOperand ? { name } : false;
}

/** What the expression at `value` gives. */
export function expressionWords(text: string, value: JustValue, names: NameFacts): ExpressionWords {
  const known = expressionValue(text, value, names.textOf);
  const start = expressionStart(text, value);
  const isRuledOut = typeof start === "boolean" ? start : names.isRuledOut(start.name);
  return {
    text: known,
    strings: known === undefined ? value.literals.map(({ content }) => content) : [],
    isFlagRuledOut: known === undefined && isRuledOut,
  };
}

/** The words of an expression as a call passes them (above). */
export function passedWords({ text, strings, isFlagRuledOut }: ExpressionWords): string[] {
  return text === undefined ? [...strings, ...(isFlagRuledOut ? [] : [COMPUTED])] : [text];
}

/**
 * The words of a shell word with interpolations in it (`{{dir}}/a.yaml`): each interpolation is
 * read by `holeWords`, and a word whose start rules an old flag out hides none.
 */
export function filledWords(word: string, holeWords: (inner: string) => ExpressionWords): string[] {
  const strings: string[] = [];
  let filled = "";
  let from = 0;
  for (const { start, end } of interpolationsOf(word)) {
    const hole = holeWords(word.slice(start + 2, end - 2));
    appendAll(strings, hole.strings);
    filled += word.slice(from, start);
    filled += hole.text ?? (hole.isFlagRuledOut ? COMPUTED_PATH : COMPUTED);
    from = end;
  }
  filled += word.slice(from);
  return mayHideFlag(filled) ? [...strings, filled] : strings;
}

/** The expression that is a whole text. */
export const wholeExpression = (text: string): JustValue => ({
  start: 0,
  end: text.length,
  literals: literalsBetween(text, 0, text.length),
});
