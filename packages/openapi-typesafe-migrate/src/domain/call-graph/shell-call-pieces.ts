import type { OpenEdge } from "../closed-set.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import { parameterFormOf } from "../shell-lexer/parameter-forms.js";
import type { WordPart } from "../shell-lexer/word-parts.js";
import type { ShellWord } from "../shell-word-parts.js";
import {
  ALL_WORDS,
  type ArgPiece,
  type AskedSlot,
  type ForwardPiece,
  isNamedSlot,
  keepsOrder,
  movedSlot,
  type OwnWord,
  type Slot,
} from "./caller-slots.js";
import {
  appendedValueWords,
  isOptionValue,
  mayGiveFlag,
  mayHoldUnseenFlag,
} from "./flag-places.js";
import { type HiddenFlags, NO_HIDDEN_FLAGS } from "./hidden-flags.js";
import type { CallerWords } from "./parameter-shifts.js";
import type { WordReader, WordReading } from "./word-reading.js";

/**
 * The words of a shell call as pieces of the call graph (docs/architecture/migrate-call-graph.md,
 * "Positions"): a word that reads one exact slot (word-reading.ts) is a forward of the caller's
 * words (`"$@"`, `"${@:2}"`, `$1`, `"$s"` with `s="$1"`, a make `$(1)`); an open one is a
 * forward of all of them at no known place; any other a written word, proven to give one field
 * only where no part of it may split, glob, expand to nothing or to many (`$X`, `*`, `{a,b}`,
 * `"${a[@]}"`).
 */

/** A literal that the shell may expand into other fields: a glob, or a brace word (any `{`). */
const EXPANDING_LITERAL_RE = /[*?[{]/;

/** Whether a parameter part in double quotes gives one field: not `"$@"` nor `"${a[@]}"`. */
function isOneFieldParameter(written: string): boolean {
  const form = parameterFormOf(written);
  return (
    !(form.kind === "positional" && form.isAll && form.slot.kind === "from") &&
    !(form.kind === "named" && form.elements === "all") &&
    form.kind !== "open-positional"
  );
}

/** Whether the parts inside double quotes are proven to give exactly one field. */
const isQuotedOneField = (text: string, parts: readonly WordPart[]): boolean =>
  parts.every(
    (part) =>
      part.kind !== "param" || isOneFieldParameter(text.slice(part.span.start, part.span.end)),
  );

/** Whether a word's parts are proven to give exactly one field (above). */
function isOneField(text: string, parts: readonly WordPart[]): boolean {
  return parts.every((part) => {
    switch (part.kind) {
      case "literal":
        return !EXPANDING_LITERAL_RE.test(text.slice(part.span.start, part.span.end));
      case "escape":
      case "single-quoted":
        return true;
      case "double-quoted":
        return isQuotedOneField(text, part.parts);
      default:
        return false;
    }
  });
}

/** How the words of a command are read as pieces. */
export interface PieceReading {
  /** What the commands of the body before the command leave of its callers' words. */
  readonly callerWords: CallerWords;
  readonly isEditable: boolean;
  /** The one reading of words (word-reading.ts). */
  readonly words: WordReader;
  /**
   * What a written word gives that the tool does not see, with what the text sets its variables
   * to (hidden-flags.ts); any word where not given.
   */
  readonly hidden?: (command: Invocation, index: number) => HiddenFlags | undefined;
  /** The words a forward gives where no caller sets what it reads (just-calls.ts). */
  readonly own?: ((forward: ForwardPiece, word: ShellWord) => readonly OwnWord[]) | undefined;
}

/** A word that may hold any of the body's words: all of them, at no known position. */
const OPEN_FORWARD: ForwardPiece = {
  kind: "forward",
  slot: ALL_WORDS,
  isSplit: true,
  isOneField: false,
  isOpen: true,
};

/** An open forward, of the slots it may read where the reading says which. */
const openForward = (among: readonly Slot[] | undefined): ForwardPiece =>
  among === undefined ? OPEN_FORWARD : { ...OPEN_FORWARD, among };

/** The exact forward of a slot. */
const slotForward = (
  { isSplit, isOneField, isApart }: Extract<WordReading, { kind: "slot" }>,
  slot: Slot,
): ForwardPiece => ({ kind: "forward", slot, isSplit, isOneField, isApart });

/**
 * A word that reads the parameters by its own form, given what the commands before it leave of
 * the callers' words: a slot moved by the sure shifts, any word after an unsure change, and none
 * after a `set` that replaced them. A named slot is no parameter of the shell.
 */
function ownForward(read: Exclude<WordReading, { kind: "literal" }>, words: CallerWords) {
  if (read.kind === "slot" && isNamedSlot(read.slot)) {
    return slotForward(read, read.slot);
  }
  switch (words.kind) {
    case "shifted":
      return read.kind === "open"
        ? openForward(read.among)
        : slotForward(read, movedSlot(read.slot, words.shift));
    case "unsure":
      // Any of the words may stand there, but quotes still keep each one whole.
      return read.kind === "open"
        ? openForward(read.among)
        : { ...openForward(undefined), isSplit: read.isSplit };
    case "replaced": {
      const named = read.kind === "open" ? (read.among ?? []).filter(isNamedSlot) : [];
      return named.length === 0 ? undefined : openForward(named);
    }
  }
}

/** The pieces of what a command puts into the text of a second shell by one expansion. */
export function outerPieces(read: WordReading, words: CallerWords): readonly ArgPiece[] {
  const forward = read.kind === "literal" ? undefined : ownForward(read, words);
  return forward === undefined ? [] : [forward];
}

/** A word that reads the parameters where a sure `set` replaced the callers' words. */
const REPLACED = "replaced";

/**
 * The forward the word at `index` is, if it reads a parameter, or that a `set` replaced what it
 * reads. A copy (`"$s"`) reads the slot where its variable is set, with the changes before it in
 * it already.
 */
function forwardPiece(invocation: Invocation, index: number, reading: PieceReading) {
  const read = reading.words(invocation, index);
  if (read.kind === "literal") {
    return undefined;
  }
  if (read.isCopy === true) {
    return read.kind === "open" ? openForward(read.among) : slotForward(read, read.slot);
  }
  return ownForward(read, reading.callerWords) ?? REPLACED;
}

/**
 * The word of a call that a `set` of its body gives (`set -- a; bash gen.sh "$1" -it`): it keeps
 * its place, and the old flags of the `set` are the call's own (`GraphCall.passed`).
 */
const replacedWord = (isOneField: boolean): ArgPiece => ({
  ...{ kind: "written", value: "", isOneField, hidden: NO_HIDDEN_FLAGS },
});

/** The pieces of the words of `invocation` from index `from` (above). */
export const piecesOf = (invocation: Invocation, from: number, reading: PieceReading): ArgPiece[] =>
  piecesAt(
    invocation,
    invocation.lexed.slice(from).map((_, offset) => from + offset),
    reading,
  );

/** The pieces of the words of `invocation` at the indexes `indexes`, in their order (above). */
export function piecesAt(
  invocation: Invocation,
  indexes: readonly number[],
  reading: PieceReading,
): ArgPiece[] {
  const { text } = invocation.script;
  return indexes.flatMap((index): ArgPiece[] => {
    const lexed = invocation.lexed[index];
    if (lexed === undefined) {
      return [];
    }
    const forward = forwardPiece(invocation, index, reading);
    if (forward === REPLACED) {
      return [replacedWord(isOneField(text, lexed.parts))];
    }
    if (forward !== undefined) {
      const own = reading.own?.(forward, invocation.words[index] as ShellWord);
      return [own === undefined ? forward : { ...forward, own }];
    }
    const word = invocation.words[index] as ShellWord;
    const one = isOneField(text, lexed.parts);
    const hidden = reading.hidden?.(invocation, index);
    const piece = { kind: "written", value: word.value, isOneField: one, hidden } as const;
    return [reading.isEditable ? { ...piece, word } : piece];
  });
}

/** The slots a generator command reads, and whether each is read at a known place. */
export interface ReadSlots {
  readonly slots: readonly AskedSlot[];
  /** Whether no word may hold the body's words at a place the tool does not know. */
  readonly isExact: boolean;
  /** Whether the shell splits a word that reads them (`$1`, `$s` with `s="$1"`). */
  readonly isSplit: boolean;
  /** Whether a slot is read where the generator takes a flag (flag-places.ts). */
  readonly hasFlagPlace: boolean;
}

/**
 * The slots of the caller's words that a generator command reads after its program at `from`,
 * moved by the words its body's `shift` commands drop, each with whether the generator takes a
 * flag where it stands (flag-places.ts).
 */
export function readSlots(invocation: Invocation, from: number, reading: PieceReading) {
  const { text } = invocation.script;
  const forwards = invocation.lexed.slice(from).flatMap((lexed, offset) => {
    const index = from + offset;
    const piece = forwardPiece(invocation, index, reading);
    // A word whose literal parts rule a flag out (`"$s.yaml"`) gives the generator no flag,
    // whatever the callers pass: it reads no slot that matters here (flag-places.ts).
    if (piece === undefined || piece === REPLACED || !mayHoldUnseenFlag(text, lexed.parts)) {
      return [];
    }
    const isOneField = piece.isOpen === true ? isOneFieldWord(text, lexed.parts) : piece.isOneField;
    const isFlagPlace = mayGiveFlag(invocation, { index, from, isOneField });
    return [{ piece, isFlagPlace }];
  });
  const slots = forwards.flatMap(({ piece, isFlagPlace }) =>
    (piece.among ?? [piece.slot]).map((slot) => ({
      ...{ slot, isFlagPlace },
      isInOrder: keepsOrder(piece),
    })),
  );
  const isExact = forwards.every(({ piece }) => piece.isOpen !== true);
  const isSplit = forwards.some(({ piece }) => piece.isSplit);
  const hasFlagPlace = slots.some((slot) => slot.isFlagPlace);
  return { slots, isExact, isSplit, hasFlagPlace } satisfies ReadSlots;
}

/**
 * The slots that a generator command reads of the words a runner or an alias's use appends to
 * it: the first ones stand where it takes a value (flag-places.ts), and any after them may be
 * a flag.
 */
export function appendedSlots(invocation: Invocation, from: number): AskedSlot[] {
  const values = appendedValueWords(invocation, from);
  const taken = Array.from({ length: values }, (_, index) => ({
    slot: { kind: "at", position: index + 1 } as const,
    isFlagPlace: false,
  }));
  return [
    ...taken,
    { slot: { kind: "from", position: values + 1 }, isFlagPlace: true, isInOrder: true },
  ];
}

/** Whether an open word is one field: in double quotes, with no part that may give many. */
const isOneFieldWord = (text: string, parts: readonly WordPart[]): boolean =>
  parts.length === 1 && parts[0]?.kind === "double-quoted" && isOneField(text, parts);

/**
 * Whether the generator reads its parameters only as whole words (`"$@"`, `"$1"`) at a flag
 * place: a glued or open word (`"$1.yaml"`) or a word after a value option (`--redoc "$1"`)
 * may give a caller's word as a value. A word a caller passes that no parameter reads reaches
 * nothing.
 */
export function readsWholeWordsAsFlags(invocation: Invocation, words: WordReader): boolean {
  return invocation.words.every((_, index) => {
    const read = words(invocation, index);
    return (
      read.kind === "literal" || (read.kind === "slot" && !isOptionValue(invocation, index, 0))
    );
  });
}

/** Whether a word of a command reads a parameter the shell splits (`$@`, `$1`), or open. */
export const readsSplitParameters = (invocation: Invocation, words: WordReader): boolean =>
  invocation.words.some((_, index) => {
    const read = words(invocation, index);
    return read.kind === "open" || (read.kind === "slot" && read.isSplit);
  });

/** Whether a command's words read a parameter of its body at all. */
export const readsParameters = (invocation: Invocation, words: WordReader): boolean =>
  invocation.words.some((_, index) => words(invocation, index).kind !== "literal");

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

/** The values of a call's written pieces. */
export const writtenValues = (pieces: readonly ArgPiece[]): string[] =>
  pieces.flatMap((piece) => (piece.kind === "written" ? [piece.value] : []));
