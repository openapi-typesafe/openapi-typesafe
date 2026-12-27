import { rawStructure } from "../raw-word-structure.js";
import { OPENER, type StructureIndex } from "../shell-lexer/structure-index.js";
import type { ShellWord } from "../shell-word-parts.js";
import type { Span } from "../source/span.js";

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
  let from = 0;
  for (const skipped of evaluatedSpans(raw)) {
    parts.push({ start: word.start + from, end: word.start + skipped.start });
    from = skipped.end;
  }
  parts.push({ start: word.start + from, end: word.start + raw.length });
  return parts;
}

/**
 * The spans of a raw word that the shell evaluates as more than text, in order: a substitution
 * (also of a process), arithmetic (which evaluates a variable named in it as an expression,
 * recursively), the evaluated part of a parameter expansion, or an old arithmetic `$[…]`, which
 * the lexer reads as text. One walk over the structure index: the word of an expansion that
 * evaluates no part of itself is walked on, so what it holds is found too.
 */
function evaluatedSpans(raw: string): Span[] {
  const index = rawStructure(raw);
  const spans: Span[] = [];
  for (let at = 0; at < raw.length; ) {
    const evaluated = evaluatedAt(raw, index, at);
    if (evaluated !== undefined) {
      spans.push(evaluated);
    }
    at = evaluated?.end ?? nextPlace(raw, index, at);
  }
  return spans;
}

/** The evaluated span that starts at `at`, or undefined. */
function evaluatedAt(raw: string, index: StructureIndex, at: number): Span | undefined {
  const kind = index.kindAt(at);
  if (EVALUATED.has(kind)) {
    return { start: at, end: index.endAt(at) };
  }
  if (kind === OPENER.PARAM && raw.startsWith(PARAMETER_OPEN, at)) {
    return expansionEvaluatedSpan(raw, { start: at, end: index.endAt(at) });
  }
  const isOldArithmetic = kind === OPENER.NONE && raw.startsWith(OLD_ARITHMETIC_OPEN, at);
  return isOldArithmetic
    ? { start: at, end: oldArithmeticClose(raw, at) ?? raw.length }
    : undefined;
}

/** The place after `at` to look at: past a quote of literal text, a hole or an escape. */
function nextPlace(raw: string, index: StructureIndex, at: number): number {
  if (SKIPPED.has(index.kindAt(at))) {
    return index.endAt(at);
  }
  return raw[at] === BACKSLASH ? at + ESCAPE_WIDTH : at + 1;
}

/** The pieces that the shell evaluates whole. */
const EVALUATED: ReadonlySet<number> = new Set([
  OPENER.SUBST,
  OPENER.ARITH,
  OPENER.BACKQUOTE,
  OPENER.PROCESS_SUBST,
]);
/** The pieces whose text is literal: no substitution in them runs. */
const SKIPPED: ReadonlySet<number> = new Set([
  OPENER.SINGLE_QUOTE,
  OPENER.ANSI_C_QUOTE,
  OPENER.HOLE,
]);
const BACKSLASH = "\\";
const ESCAPE_WIDTH = 2;
const PARAMETER_OPEN = "${";
const OLD_ARITHMETIC_OPEN = "$[";
const BRACKET_OPEN = "[";
const BRACKET_CLOSE = "]";

/**
 * The index after the `]` that closes the old arithmetic `$[` at `start`, or undefined when the
 * text closes none: a word of `$[ x ]` split at its blanks (bash reads it whole).
 */
function oldArithmeticClose(text: string, start: number): number | undefined {
  let depth = 0;
  for (let index = start + 1; index < text.length; index++) {
    depth += text[index] === BRACKET_OPEN ? 1 : text[index] === BRACKET_CLOSE ? -1 : 0;
    if (depth === 0) {
      return index + 1;
    }
  }
  return undefined;
}

/**
 * The part of a parameter expansion at `index` that evaluates its value or arithmetic: all of it
 * for a subscript (`${a[x]}`, not `${a[@]}`), an indirect expansion (`${!x}`, which reads the
 * value of `x` as a name such as `a[$(…)]`; not `${!x@}` or `${!a[@]}`) or a prompt expansion
 * (`${x@P}`), and only the offset and length of a substring (`${x:1:x}`, also after a whole
 * array: `${a[@]:x}`). An offset of plain numbers (`${x: -5}`, `${x:0:20}`) evaluates nothing.
 * A subscript of an associative array is no arithmetic, but the tool does not know the kind of
 * an array, so it counts as one.
 */
function expansionEvaluatedSpan(raw: string, { start: index, end }: Span): Span | undefined {
  const whole = { start: index, end };
  const head = index + PARAMETER_OPEN.length;
  const name = nameEnd(raw, SPECIAL_PARAMETERS.has(raw[head] ?? "") ? head + 1 : head);
  if (raw[head] === INDIRECT && name > head + 1 && !INDIRECT_LISTS.has(raw[name] ?? "")) {
    return whole;
  }
  const isWholeArray = WHOLE_ARRAY.has(raw.slice(name, name + WHOLE_ARRAY_WIDTH));
  if (raw[name] === SUBSCRIPT_OPEN && !isWholeArray) {
    return whole;
  }
  const after = isWholeArray ? name + WHOLE_ARRAY_WIDTH : name;
  if (raw.startsWith(PROMPT_TRANSFORM, after)) {
    return whole;
  }
  if (raw[after] !== COLON || DEFAULT_OPERATORS.has(raw[after + 1] ?? "")) {
    return undefined;
  }
  const close = raw[end - 1] === BRACE_CLOSE ? end - 1 : end;
  const offset = { start: after + 1, end: close };
  return NUMBER_OFFSET_RE.test(raw.slice(offset.start, offset.end)) ? undefined : offset;
}

/** The end of the name that starts at `at`, or `at` for none. */
function nameEnd(raw: string, at: number): number {
  let end = at;
  while (NAME_CHAR_RE.test(raw[end] ?? "")) {
    end++;
  }
  return end;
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
const WHOLE_ARRAY_WIDTH = "[@]".length;
const INDIRECT = "!";
/** What after `${!name` lists names or keys instead of reading a value: `${!x@}`, `${!a[@]}`. */
const INDIRECT_LISTS: ReadonlySet<string> = new Set(["@", "*", "["]);
/** The prompt transform, which expands the value as a prompt string: `$(…)` in it runs. */
const PROMPT_TRANSFORM = "@P";
const BRACE_CLOSE = "}";
/** A substring offset and length of numbers only, which no name can make run. */
const NUMBER_OFFSET_RE = /^\s*-?\d+\s*(?::\s*-?\d+\s*)?$/;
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
