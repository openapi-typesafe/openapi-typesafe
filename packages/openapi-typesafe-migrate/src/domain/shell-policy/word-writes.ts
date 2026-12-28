import { appendAll } from "../list-append.js";

/**
 * The variables a command's words write as the shell expands them (ADR-048, sixth review of
 * stage 1), whatever the command runs: `${v:=x}` and `${v=x}` (also of an element,
 * `${a[1]:=x}`), and an assignment in arithmetic: `$(( n = 1 ))`, `(( n++ ))`, a subscript
 * (`${a[i=2]}`), `let n=1`. An element counts as its array. The scan reads the raw text but
 * for its single-quoted parts, so it may find more than the shell writes, never less. A name
 * the run computes (`(( $n = 1 ))`) is unknown: undefined; so is a word with a substitution
 * that runs in the current shell (`${ cmd; }`, seventh review).
 */

/** `${NAME` or `${NAME[…]`, then `=` or `:=`. */
const ASSIGNING_EXPANSION_RE = /\$\{([A-Za-z_]\w*)(?:\[[^\][]*\])?:?=/g;
/**
 * A name in arithmetic before an assignment operator (`=`, `+=`, `<<=`, not `==`), with the
 * character before it: a `$` or `{` there means the run computes the name (`$n = 1`,
 * `${n} = 1`, whose `}` the pattern takes too).
 */
const ARITHMETIC_ASSIGN_RE =
  /(^|\W)([A-Za-z_]\w*)\}?\s*(?:\[[^\][]*\]\s*)?(?:[-+*/%&|^]|<<|>>)?=(?!=)/g;
/** A name in arithmetic with `++` or `--` before it, and a `$` or `${` if computed. */
const ARITHMETIC_PRE_STEP_RE = /(?:\+\+|--)\s*(\$\{?)?([A-Za-z_]\w*)/g;
/** A name in arithmetic with `++` or `--` after it, with the character before it (above). */
const ARITHMETIC_POST_STEP_RE = /(^|\W)([A-Za-z_]\w*)\}?\s*(?:\[[^\][]*\]\s*)?(?:\+\+|--)/g;
const COMPUTING_MARKS: ReadonlySet<string> = new Set(["$", "{"]);
const ARITHMETIC_OPEN = "((";
const ARITHMETIC_CLOSE = "))";
const SUBSCRIPT_OPEN = "[";
const SUBSCRIPT_CLOSE = "]";
const BACKSLASH = "\\";
const SINGLE_QUOTE = "'";
const DOUBLE_QUOTE = '"';
/**
 * A substitution that runs its commands in the current shell (bash 5.3): `${ cmd; }` and
 * `${| cmd; }`. The tool does not read its commands, so it may write any name.
 */
const CURRENT_SHELL_SUBSTITUTION_RE = /\$\{(?:[\s|]|$)/;
/** An expansion or a command substitution. */
const EXPANDING_RE = /[$`]/;

/** The names one pattern finds, or undefined where the character before one computes it. */
function namesFound(text: string, pattern: RegExp): string[] | undefined {
  const names: string[] = [];
  for (const match of text.matchAll(pattern)) {
    if (COMPUTING_MARKS.has((match[1] ?? "").slice(0, 1))) {
      return undefined;
    }
    names.push(match[2] as string);
  }
  return names;
}

/** The names an arithmetic text assigns, or undefined where one is computed. */
export function arithmeticWrites(text: string): string[] | undefined {
  const found = [ARITHMETIC_ASSIGN_RE, ARITHMETIC_PRE_STEP_RE, ARITHMETIC_POST_STEP_RE].map(
    (pattern) => namesFound(text, pattern),
  );
  return found.some((names) => names === undefined)
    ? undefined
    : found.flatMap((names) => names ?? []);
}

/**
 * The texts from each `open` to the next `close` (to the end where none is), each read once: an
 * opener inside a text is part of it, so a word of N openers costs N, not N².
 */
function enclosedTexts(raw: string, open: string, close: string): string[] {
  const texts: string[] = [];
  for (let at = raw.indexOf(open); at >= 0; ) {
    const end = raw.indexOf(close, at + open.length);
    texts.push(raw.slice(at + open.length, end < 0 ? raw.length : end));
    at = end < 0 ? -1 : raw.indexOf(open, end + close.length);
  }
  return texts;
}

/** The arithmetic texts of a raw word: each `((…))` and each subscript `[…]`. */
const arithmeticTexts = (raw: string): string[] => [
  ...enclosedTexts(raw, ARITHMETIC_OPEN, ARITHMETIC_CLOSE),
  ...enclosedTexts(raw, SUBSCRIPT_OPEN, SUBSCRIPT_CLOSE),
];

/**
 * A raw word without its single-quoted parts (`'…'`, `$'…'`), which the shell does not expand:
 * `awk '{ n = 1 }'` writes no variable of the shell. Inside double quotes a `'` is a character.
 */
function expandedText(raw: string): string {
  let text = "";
  let isDouble = false;
  for (let at = 0; at < raw.length; at += 1) {
    const char = raw[at] ?? "";
    if (char === BACKSLASH) {
      text += raw.slice(at, at + 2);
      at += 1;
    } else if (char === SINGLE_QUOTE && !isDouble) {
      const end = raw.indexOf(SINGLE_QUOTE, at + 1);
      at = end < 0 ? raw.length : end;
    } else {
      isDouble = char === DOUBLE_QUOTE ? !isDouble : isDouble;
      text += char;
    }
  }
  return text;
}

/** Whether a raw word expands a parameter or a command outside single quotes. */
export const isExpandedWord = (raw: string): boolean => EXPANDING_RE.test(expandedText(raw));

/** The names a raw word writes as it expands (above), or undefined where one is computed. */
export function wordWrites(raw: string): string[] | undefined {
  const expanded = expandedText(raw);
  if (CURRENT_SHELL_SUBSTITUTION_RE.test(expanded)) {
    return undefined;
  }
  const names = [...expanded.matchAll(ASSIGNING_EXPANSION_RE)].map((match) => match[1] as string);
  for (const text of arithmeticTexts(expanded)) {
    const assigned = arithmeticWrites(text);
    if (assigned === undefined) {
      return undefined;
    }
    appendAll(names, assigned);
  }
  return names;
}
