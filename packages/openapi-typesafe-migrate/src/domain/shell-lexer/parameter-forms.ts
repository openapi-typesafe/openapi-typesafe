import { isNameChar, isNameStart } from "./shell-syntax.js";

/**
 * What one parameter expansion is (docs/architecture/migrate-reader.md, "Parameter forms"):
 * the one reading of `$1`, `"${@:2}"`, `${1:-x}`, `$X`, `${a[@]}` that every reader of shell
 * words goes through. The union is closed and total: a form not listed as exact is
 * `open-positional` when it may hold the caller's words, so no reader guesses.
 */

/** A place in the caller's words: the word at a position, or all from it (call-graph.md). */
export type PositionalSlot =
  | { readonly kind: "from"; readonly position: number }
  | { readonly kind: "at"; readonly position: number };

export type ParameterForm =
  /**
   * `$1`, `${2}`, `$@`, `$*`, `${@}`, `${@:2}`, `${@:3:1}`: exactly these words. `${2+"$2"}` is
   * `$2` that gives no word where it is not set (`isOptional`), in quotes of its own (`isQuoted`).
   */
  | {
      readonly kind: "positional";
      readonly slot: PositionalSlot;
      readonly isAll: boolean;
      readonly isOptional?: boolean;
      readonly isQuoted?: boolean;
    }
  /** `${1:-x}` or `${1-x}` with a written default: the word, or the default where it is not. */
  | { readonly kind: "positional-default"; readonly position: number; readonly fallback: string }
  /**
   * Any other form that reads the caller's words: `${1:+…}`, `${1:1}`, `${!#}`, `${X:-$1}`; with
   * the word of its operator where it has one (`-it` of `${1:+-it}`), which the run may give.
   * `"${@: -1}"`, `${@:$n}` and `${!#}` give words of the callers, only not which (`isWhole`).
   */
  | { readonly kind: "open-positional"; readonly word?: string; readonly isWhole?: boolean }
  /**
   * `$X`, `${X}`: its value; `${X[@]}`, `${X[*]}`: all its elements; `${X[1]}`, `${X:-y}`,
   * `${X#y}`: some of its value, changed (`isChanged`), which holds what the value holds.
   */
  | {
      readonly kind: "named";
      readonly name: string;
      readonly elements?: "all" | "star";
      readonly isChanged?: boolean;
    }
  /** Any other form: `$?`, `$#`, `$0`, `${X:-y}`, `${#X}`; it never holds the caller's words. */
  | { readonly kind: "other" };

const DOLLAR = "$";
const OPEN_BRACE = "{";
const CLOSE_BRACE = "}";
const ALL_AT = "@";
const ALL_STAR = "*";
const COLON = ":";
const DASH = "-";
/** The operators whose word the shell may give in place of the parameter (POSIX 2.6.2). */
const WORD_OPERATORS: ReadonlySet<string> = new Set(["-", "=", "+", "?"]);
const INDIRECT = "!";
const LENGTH = "#";
const FIRST = 1;
const OTHER: ParameterForm = { kind: "other" };
const OPEN: ParameterForm = { kind: "open-positional" };
const OPEN_WORDS: ParameterForm = { kind: "open-positional", isWhole: true };
/** `${!#}`: the last word. */
const LAST_WORD = "!#";
/** Characters of a default that may expand or split: then the default is no written word. */
const EXPANDING_CHARS = new Set(["$", "`", "\\", '"', "'", "*", "?", "[", "{", " ", "\t"]);

const isDigit = (char: string | undefined): boolean =>
  char !== undefined && char >= "0" && char <= "9";

/** The digits at the start of `text`, or "". */
function digitsOf(text: string): string {
  let end = 0;
  while (isDigit(text[end])) {
    end += 1;
  }
  return text.slice(0, end);
}

/** The name at the start of `text`, or "". */
function nameOf(text: string): string {
  if (!isNameStart(text[0] ?? "")) {
    return "";
  }
  let end = 1;
  while (end < text.length && isNameChar(text[end] as string)) {
    end += 1;
  }
  return text.slice(0, end);
}

/** Whether `text` reads a parameter of the caller's words anywhere: `$1`, `$@`, `${2:-x}`. */
export function readsPositional(text: string): boolean {
  for (let at = text.indexOf(DOLLAR); at !== -1; at = text.indexOf(DOLLAR, at + 1)) {
    const next = text[at + 1];
    const isBrace = next === OPEN_BRACE;
    const first = isBrace ? text[at + 2] : next;
    const isRead = (first !== "0" && isDigit(first)) || first === ALL_AT || first === ALL_STAR;
    // `${!…}` reads a name another word gives, which may be a position; `${#}` is a count.
    if (isRead || (isBrace && first === INDIRECT)) {
      return true;
    }
  }
  return false;
}

/** The form of the parameter expansion `written` (`$…` or `${…}`), as the shell reads it. */
export function parameterFormOf(written: string): ParameterForm {
  if (!written.startsWith(DOLLAR)) {
    return OTHER;
  }
  if (written[1] !== OPEN_BRACE) {
    return bareForm(written.slice(1));
  }
  if (!written.endsWith(CLOSE_BRACE)) {
    return readsPositional(written) ? OPEN : OTHER;
  }
  return bracedForm(written.slice(2, -1));
}

/** The form of `$name`, `$1`, `$@`: one character or one name, nothing after it. */
function bareForm(body: string): ParameterForm {
  if (body === ALL_AT || body === ALL_STAR) {
    return { kind: "positional", slot: { kind: "from", position: FIRST }, isAll: true };
  }
  if (isDigit(body) && body !== "0") {
    return atForm(Number(body));
  }
  const name = nameOf(body);
  return name !== "" && name === body ? { kind: "named", name } : OTHER;
}

const atForm = (position: number): ParameterForm => ({
  kind: "positional",
  slot: { kind: "at", position },
  isAll: false,
});

/** The form of the inside of `${…}`. */
function bracedForm(body: string): ParameterForm {
  const first = body[0];
  if (first === ALL_AT || first === ALL_STAR) {
    return allForm(body.slice(1));
  }
  if (first === INDIRECT) {
    return body === LAST_WORD ? OPEN_WORDS : OPEN;
  }
  if (first === LENGTH) {
    return OTHER;
  }
  const digits = digitsOf(body);
  if (digits !== "" && digits !== "0") {
    return numberedForm(Number(digits), body.slice(digits.length));
  }
  if (digits !== "") {
    return readsPositional(body) ? OPEN : OTHER;
  }
  return namedForm(body);
}

/**
 * The word of a use-default, assign, use-alternative or error operator at the start of `rest`
 * (`:-x`, `-x`, `:=x`, `+x`, `:?x`), and whether it is the use-default one; else undefined.
 */
function operatorWord(rest: string): { word: string; isDefault: boolean } | undefined {
  const at = rest.startsWith(COLON) ? 1 : 0;
  const operator = rest[at] ?? "";
  return WORD_OPERATORS.has(operator)
    ? { word: rest.slice(at + 1), isDefault: operator === DASH }
    : undefined;
}

/** An inexact form of the caller's words, with its operator's word if it has one. */
function openForm(rest: string): ParameterForm {
  const word = operatorWord(rest)?.word;
  return word === undefined ? OPEN : { kind: "open-positional", word };
}

/** `${@}`, `${@:2}`, `${@:3:1}`; any other operator on all the words is open. */
function allForm(rest: string): ParameterForm {
  if (rest === "") {
    return { kind: "positional", slot: { kind: "from", position: FIRST }, isAll: true };
  }
  if (operatorWord(rest) !== undefined) {
    return openForm(rest);
  }
  const [offset, length, ...more] = rest.startsWith(COLON) ? rest.slice(1).split(COLON) : [];
  const isOffset = offset !== undefined && offset === digitsOf(offset) && Number(offset) >= FIRST;
  if (!isOffset || more.length > 0) {
    return offset === undefined ? OPEN : OPEN_WORDS;
  }
  if (length === undefined) {
    return { kind: "positional", slot: { kind: "from", position: Number(offset) }, isAll: true };
  }
  const slot: PositionalSlot = { kind: "at", position: Number(offset) };
  return length === "1" ? { kind: "positional", slot, isAll: true } : OPEN_WORDS;
}

/** The word of `${1+"$@"}`, `${2:+"$2"}`: the parameters the form stands for, and its quotes. */
const ALTERNATIVE_RE = /^:?\+("?)\$(?:([@1-9])|\{(@|[1-9]\d*)\})\1$/;

/**
 * The parameter that a use-alternative form gives where it is set: its own (`${2+"$2"}`), or all
 * of them from the first (`${1+"$@"}`, the old way to pass no word where there is none). It gives
 * the words of the plain form, and none where that would give an empty one.
 */
function alternativeForm(position: number, rest: string): ParameterForm | undefined {
  const [, quote = "", bare, braced] = ALTERNATIVE_RE.exec(rest) ?? [];
  const name = bare ?? braced;
  const isAll = name === ALL_AT && position === FIRST;
  if (!isAll && Number(name) !== position) {
    return undefined;
  }
  const slot: PositionalSlot = { kind: isAll ? "from" : "at", position };
  return { kind: "positional", slot, isAll, isOptional: true, isQuoted: quote !== "" };
}

/** `${2}`, `${2:-x}`, `${2-x}`, `${2+"$2"}`; any other operator on a numbered one is open. */
function numberedForm(position: number, rest: string): ParameterForm {
  if (rest === "") {
    return atForm(position);
  }
  const alternative = alternativeForm(position, rest);
  if (alternative !== undefined) {
    return alternative;
  }
  const operator = operatorWord(rest);
  const fallback = operator?.isDefault === true ? operator.word : undefined;
  const isWritten = fallback !== undefined && [...fallback].every((c) => !EXPANDING_CHARS.has(c));
  return isWritten ? { kind: "positional-default", position, fallback } : openForm(rest);
}

/** `${X}`, `${X[@]}`, `${X[*]}`, or an operator on a name, open where it reads a position. */
function namedForm(body: string): ParameterForm {
  const name = nameOf(body);
  const rest = body.slice(name.length);
  if (name !== "" && rest === "") {
    return { kind: "named", name };
  }
  if (name !== "" && (rest === "[@]" || rest === "[*]")) {
    return { kind: "named", name, elements: rest === "[@]" ? "all" : "star" };
  }
  if (readsPositional(body)) {
    return OPEN;
  }
  return name === "" ? OTHER : { kind: "named", name, isChanged: true };
}

/** The number of a make `$(call …)` argument written as a whole word (`$(1)`, `${2}`, `$1`). */
export function makeArgumentOf(written: string): number | undefined {
  const isWrapped =
    (written.startsWith("$(") && written.endsWith(")")) ||
    (written.startsWith("${") && written.endsWith(CLOSE_BRACE));
  const body = isWrapped ? written.slice(2, -1) : written.slice(1);
  const digits = digitsOf(body);
  const isNumber = written.startsWith(DOLLAR) && digits === body && digits !== "";
  return isNumber && !digits.startsWith("0") ? Number(digits) : undefined;
}
