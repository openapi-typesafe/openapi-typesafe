import {
  BACKSLASH,
  PARAMETER_OPEN,
  parameterExpansionEnd,
  type ShellWord,
  substitutionEnd,
} from "../shell-word-parts.js";
import type { Span } from "../source/span.js";
import {
  arithmeticEnd,
  OLD_ARITHMETIC_OPEN,
  oldArithmeticClose,
  processSubstitutionEnd,
} from "../substitution-scan.js";

/**
 * The places in a Source that name a variable, a function or a file: every word of the text is
 * looked at, also in comments and quotes, so a place the tool does not model is never missed.
 * A name counts wherever no letter, digit or `_` touches it (`$x`, `${x[@]}`, `n=x`, `$x.sh`),
 * so it counts more often than the shell uses it, never less: a longest match of a name has no
 * such character after it, and only a digit can stand before it. A file counts by its last path
 * segment, so `./g.sh`, `d/g.sh` and `"$DIR/g.sh"` all name `g.sh`: a `cd` between a write and
 * a run is followed by matching more, never less.
 */

const NAME_RE = /[A-Za-z_][A-Za-z0-9_]*/g;
/** A digit before a name makes it part of a longer word (`1x`); `$x-1` and `$x.sh` use `x`. */
const DIGIT_RE = /\d/;
/** A path: the text between blanks, operators, quotes and `=` (`F=g.sh` names `g.sh`). */
const PATH_RE = /[^\s;&|<>()'"`=]+/g;
const PATH_SEPARATOR = "/";
const SINGLE_QUOTE = "'";
const DOUBLE_QUOTE = '"';

/** The places of each of `names` in `source`, as names. */
export function nameOccurrences(source: string, names: ReadonlySet<string>): Map<string, number[]> {
  const places = new Map<string, number[]>();
  for (const match of source.matchAll(NAME_RE)) {
    const start = match.index;
    if (!DIGIT_RE.test(source[start - 1] ?? "") && names.has(match[0])) {
      const list = places.get(match[0]) ?? [];
      list.push(start);
      places.set(match[0], list);
    }
  }
  return places;
}

/** The places of each of `files` in `source`, as the last segment of a path. */
export function pathOccurrences(source: string, files: ReadonlySet<string>): Map<string, number[]> {
  const places = new Map<string, number[]>();
  for (const match of source.matchAll(PATH_RE)) {
    const at = match[0].lastIndexOf(PATH_SEPARATOR) + 1;
    const file = match[0].slice(at);
    if (files.has(file)) {
      const list = places.get(file) ?? [];
      list.push(match.index + at);
      places.set(file, list);
    }
  }
  return places;
}

/**
 * The parts of a word outside its command substitutions (`$(…)`, `` `…` ``), its arithmetic
 * (`$((…))`, `$[…]`) and its process substitutions, as spans of the Source: a substitution runs
 * its own commands, and arithmetic evaluates the value of a variable named in it as an
 * expression (`a[$(…)]` runs), so each is decided by itself, never as a part of a safe word
 * (`rm -f "$(echo "$x" | sh)"`). A word read from other text than the Source (`written`) has
 * no such spans.
 */
export function plainParts(word: ShellWord): Span[] {
  if (word.written !== undefined) {
    return [];
  }
  const { raw } = word;
  const parts: Span[] = [];
  let [from, index, isDouble] = [0, 0, false];
  while (index < raw.length) {
    // Arithmetic evaluates a variable named in it as an expression, recursively.
    const end =
      substitutionEnd(raw, index) ??
      arithmeticEnd(raw, index) ??
      expansionArithmeticEnd(raw, index) ??
      processEnd(raw, index, isDouble);
    if (end !== undefined) {
      parts.push({ start: word.start + from, end: word.start + index });
      [from, index] = [end, end];
    } else {
      isDouble = raw[index] === DOUBLE_QUOTE ? !isDouble : isDouble;
      index = plainStep(raw, index, isDouble);
    }
  }
  parts.push({ start: word.start + from, end: word.start + raw.length });
  return parts;
}

/**
 * The end of a parameter expansion at `index` that evaluates arithmetic: a subscript
 * (`${a[x]}`, but not `${a[@]}` or `${a[*]}`) or a substring offset (`${x:0:x}`, but not
 * `${x:-…}`, `${x:=…}`, `${x:+…}`, `${x:?…}`). A subscript of an associative array is no
 * arithmetic, but the tool does not know the kind of an array, so it counts as one.
 */
function expansionArithmeticEnd(raw: string, index: number): number | undefined {
  if (!raw.startsWith(PARAMETER_OPEN, index)) {
    return undefined;
  }
  let after = index + PARAMETER_OPEN.length;
  if (SPECIAL_PARAMETERS.has(raw[after] ?? "")) {
    after++;
  }
  while (NAME_CHAR_RE.test(raw[after] ?? "")) {
    after++;
  }
  const isSubscript =
    raw[after] === SUBSCRIPT_OPEN && !WHOLE_ARRAY.has(raw.slice(after, after + 3));
  const isOffset = raw[after] === COLON && !DEFAULT_OPERATORS.has(raw[after + 1] ?? "");
  return isSubscript || isOffset ? (parameterExpansionEnd(raw, index) ?? raw.length) : undefined;
}

const NAME_CHAR_RE = /^\w$/;
/**
 * The special parameters, whose offsets are arithmetic too (`${@:x}`). The marks `!` and `#`
 * before a name (`${!a[x]}`, `${#a[x]}`) are among them, so they are skipped the same way.
 */
const SPECIAL_PARAMETERS: ReadonlySet<string> = new Set(["@", "*", "?", "$", "-", "!", "#"]);
const SUBSCRIPT_OPEN = "[";
const COLON = ":";
const WHOLE_ARRAY: ReadonlySet<string> = new Set(["[@]", "[*]"]);
const DEFAULT_OPERATORS: ReadonlySet<string> = new Set(["-", "=", "+", "?"]);

/**
 * Whether a word opens an old arithmetic `$[` that it does not close: the lexer splits
 * `$[ x ]` at its blanks, though bash reads it whole, so the words after it are arithmetic too.
 */
function opensArithmetic(word: ShellWord): boolean {
  const { raw } = word;
  for (let at = raw.indexOf(OLD_ARITHMETIC_OPEN); at !== -1; ) {
    const close = oldArithmeticClose(raw, at);
    if (close === undefined) {
      return true;
    }
    at = raw.indexOf(OLD_ARITHMETIC_OPEN, close);
  }
  return false;
}

/** The words before the first that opens an old arithmetic it does not close. */
export function beforeOpenArithmetic(words: readonly ShellWord[]): readonly ShellWord[] {
  const open = words.findIndex(opensArithmetic);
  return open === -1 ? words : words.slice(0, open);
}

/** The end of a process substitution at `index` (`<(…)`), a command, not a file name. */
const processEnd = (raw: string, index: number, isDouble: boolean): number | undefined =>
  isDouble ? undefined : processSubstitutionEnd(raw, index);

/** The index after the character at `index`, or after a single-quoted part or an escape. */
function plainStep(raw: string, index: number, isDouble: boolean): number {
  if (raw[index] === BACKSLASH) {
    return index + 2;
  }
  if (raw[index] === SINGLE_QUOTE && !isDouble) {
    const close = raw.indexOf(SINGLE_QUOTE, index + 1);
    return close === -1 ? raw.length : close + 1;
  }
  return index + 1;
}

/** Spans sorted and merged, which say in log time whether one holds a place. */
export interface SortedSpans {
  holds(place: number): boolean;
}

/** The spans, merged where they overlap; spans that only touch give the same answer either way. */
export function sortedSpans(spans: readonly Span[]): SortedSpans {
  const merged: Span[] = [];
  for (const span of [...spans].sort((left, right) => left.start - right.start)) {
    const last = merged.at(-1);
    if (last !== undefined && span.start <= last.end) {
      merged[merged.length - 1] = { start: last.start, end: Math.max(last.end, span.end) };
    } else {
      merged.push(span);
    }
  }
  return {
    holds: (place) => {
      let [low, high] = [0, merged.length];
      while (low < high) {
        const middle = (low + high) >> 1;
        if ((merged[middle] as Span).start <= place) {
          low = middle + 1;
        } else {
          high = middle;
        }
      }
      const span = merged[low - 1];
      return span !== undefined && place < span.end;
    },
  };
}
