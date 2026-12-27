import type { OpenEdge } from "../closed-set.js";
import { GENERATOR_VALUE_OPTIONS } from "../generator-options.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import type { WordPart } from "../shell-lexer/word-parts.js";
import type { ShellWord } from "../shell-word-parts.js";
import type { ArgPiece, Slot } from "./caller-slots.js";

/**
 * The words of a shell call as pieces of the call graph (docs/architecture/migrate-call-graph.md,
 * "Positions"): a parameter word is a forward of the caller's words (`"$@"`, `"${@:2}"`, `$1`, a
 * make `$(1)`), any other a written word, proven to give one field only where no part of it may
 * split, glob, expand to nothing or to many (`$X`, `*`, `{a,b}`, `"${a[@]}"`).
 */

/** All the caller's words, from an offset: `$@`, `$*`, `${@}`, `${@:2}`. */
const ALL_WORDS_RE = /^\$\{?[@*](?:[:}][^}]*)?\}?$/;
/** An offset of all the words, with nothing after it: `${@:2}`. */
const OFFSET_RE = /^\$\{[@*]:(\d+)\}$/;
/** One numbered parameter: `$1`, `${2}`, `${2:-x}`; not `$0`. */
const NUMBERED_RE = /^\$\{?([1-9]\d*)(?:[:}][^}]*)?\}?$/;
/** An argument of a make `$(call …)`: `$(1)`, `${2}`, `$1`. */
const MAKE_ARGUMENT_RE = /^\$(?:([1-9])|[({]([1-9]\d*)[)}])$/;
/** A literal that the shell may expand into other fields: a glob, or a brace word (any `{`). */
const EXPANDING_LITERAL_RE = /[*?[{]/;
/** A quoted expansion of many words: `"$@"`, `"${a[@]}"`. */
const MANY_WORDS_RE = /\$\{?@|\[@\]/;
/** A parameter reference in a word's text: `$1`, `${2}`, `$@`, `$*`, `$#`. */
const PARAMETER_RE = /\$\{?[1-9@*#]/;
/** A whole word that is one parameter: `"$@"`, `$*`, `"$1"`, `${2}`. */
const PARAMETER_WORD_RE = /^\$\{?(?:[@*]|[1-9]\d*)\}?$/;
const DOUBLE_QUOTE = '"';
const FIRST = 1;

/** The forward that a word is as a whole, and whether double quotes hold it. */
interface WordForward {
  readonly slot: Slot;
  readonly isQuoted: boolean;
  /** Whether a make argument fills it (`$(1)`), not the shell. */
  readonly isHole: boolean;
}

/** The forward a word's parts are, if they are one parameter of the caller's words. */
export function forwardOf(
  text: string,
  parts: readonly WordPart[],
  isQuoted = false,
): WordForward | undefined {
  const [part, ...rest] = parts;
  if (part === undefined || rest.length > 0) {
    return undefined;
  }
  const written = text.slice(part.span.start, part.span.end);
  if (part.kind === "double-quoted") {
    return forwardOf(text, part.parts, true);
  }
  if (part.kind === "hole") {
    const match = MAKE_ARGUMENT_RE.exec(written);
    const number = match?.[1] ?? match?.[2];
    return number === undefined ? undefined : { slot: atSlot(number), isQuoted, isHole: true };
  }
  if (part.kind !== "param") {
    return undefined;
  }
  const offset = OFFSET_RE.exec(written)?.[1];
  if (ALL_WORDS_RE.test(written)) {
    const position = Math.max(FIRST, Number(offset ?? FIRST));
    return { slot: { kind: "from", position }, isQuoted, isHole: false };
  }
  const numbered = NUMBERED_RE.exec(written)?.[1];
  return numbered === undefined ? undefined : { slot: atSlot(numbered), isQuoted, isHole: false };
}

const atSlot = (number: string): Slot => ({ kind: "at", position: Number(number) });

/** Whether a word's parts are proven to give exactly one field (above). */
function isOneField(text: string, parts: readonly WordPart[]): boolean {
  return parts.every((part) => {
    const written = text.slice(part.span.start, part.span.end);
    switch (part.kind) {
      case "literal":
        return !EXPANDING_LITERAL_RE.test(written);
      case "escape":
      case "single-quoted":
        return true;
      case "double-quoted":
        return !MANY_WORDS_RE.test(written);
      default:
        return false;
    }
  });
}

/** A forward with its slot moved by the words a `shift` of the caller dropped. */
const shiftedBy = (slot: Slot, shift: number): Slot => ({
  ...slot,
  position: slot.position + shift,
});

/** The pieces of the words of `invocation` from index `from` (above). */
export function piecesOf(
  invocation: Invocation,
  from: number,
  options: { readonly shift: number; readonly isEditable: boolean },
): ArgPiece[] {
  const { text } = invocation.script;
  return invocation.lexed.slice(from).map((lexed, offset): ArgPiece => {
    const word = invocation.words[from + offset] as ShellWord;
    const forward = forwardOf(text, lexed.parts);
    if (forward !== undefined) {
      const isOne = forward.isQuoted && forward.slot.kind === "at";
      const slot = shiftedBy(forward.slot, options.shift);
      return { kind: "forward", slot, isSplit: !forward.isQuoted, isOneField: isOne };
    }
    const one = isOneField(text, lexed.parts);
    const piece = { kind: "written", value: word.value, isOneField: one } as const;
    return options.isEditable ? { ...piece, word } : piece;
  });
}

/**
 * The slots of the caller's words that a generator command reads after its program at `from`,
 * moved by the words its body's `shift` commands drop.
 */
export function readSlots(invocation: Invocation, from: number, shift: number): Slot[] {
  const { text } = invocation.script;
  return invocation.lexed.slice(from).flatMap((lexed) => {
    const forward = forwardOf(text, lexed.parts);
    return forward === undefined ? [] : [shiftedBy(forward.slot, shift)];
  });
}

/**
 * Whether the generator reads its parameters only as whole words (`"$@"`, `"$1"`) at a flag
 * place: a glued word (`"$1.yaml"`) or a word after a value option (`--redoc "$1"`) may give a
 * caller's word as a value. A word a caller passes that no parameter reads reaches nothing.
 */
export function readsWholeWordsAsFlags(words: readonly ShellWord[]): boolean {
  return words.every(
    (word, index) =>
      !PARAMETER_RE.test(word.raw) ||
      (PARAMETER_WORD_RE.test(word.value) &&
        !GENERATOR_VALUE_OPTIONS.has(words[index - 1]?.value ?? "")),
  );
}

/** Whether a word of a command reads a parameter outside double quotes (`$@`, `$1`). */
export const readsSplitParameters = (words: readonly ShellWord[]): boolean =>
  words.some((word) => PARAMETER_RE.test(word.raw) && !word.raw.startsWith(DOUBLE_QUOTE));

/** Whether a command's words read a parameter of its body at all. */
export const readsParameters = ({ words }: Invocation): boolean =>
  words.some((word) => PARAMETER_RE.test(word.raw));

/** The programs that append words they read from their input to the command they run. */
const INPUT_APPENDERS: ReadonlySet<string> = new Set(["xargs", "parallel"]);
/** `find`'s options that run a command, which `+` ends with the found paths appended. */
const FIND_RUNNERS: ReadonlySet<string> = new Set(["-exec", "-execdir"]);
const APPENDED_PATHS = "+";

/**
 * The edge of a call whose command appends words it does not write to the word at `at` (`… |
 * xargs bash gen.sh`, `parallel bash gen.sh ::: …`, `find -exec bash gen.sh {} +`): the words
 * the body gets are not all read. Undefined where the written words are all.
 */
export function appendedEdge({ words }: Invocation, at: number): OpenEdge | undefined {
  const before = words.slice(0, at).map(({ value }) => value);
  const programs = before.map((value) => value.slice(value.lastIndexOf("/") + 1));
  const after = words.slice(at + 1).map(({ value }) => value);
  const isAppended =
    programs.some((program) => INPUT_APPENDERS.has(program)) ||
    (before.some((value) => FIND_RUNNERS.has(value)) && after.includes(APPENDED_PATHS));
  return isAppended ? "open-words" : undefined;
}
