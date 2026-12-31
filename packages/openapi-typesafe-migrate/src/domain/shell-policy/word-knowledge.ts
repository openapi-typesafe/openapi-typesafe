import { isExactParameter } from "../call-graph/word-reading.js";
import type { FileVariables, VariableReference } from "../file-variables.js";
import type { OpenReason } from "../open-reasons.js";
import { expandedName } from "../reached-variables.js";
import { placeholderFill } from "../runner-placeholders.js";
import {
  makeArgumentOf,
  type ParameterForm,
  parameterFormOf,
} from "../shell-lexer/parameter-forms.js";
import type { ShellWord } from "../shell-word-parts.js";
import { writtenOffset, writtenSpanOf } from "../word-places.js";
import { type GluedPiece, gluedPieces } from "./glued-pieces.js";
import type { KnowledgePiece } from "./knowledge-pieces.js";
import { braceFields, isFileList } from "./word-lists.js";

/**
 * What the tool knows of a word of the generator's argv (ADR-048, "Fail closed"): a list of
 * pieces, each text, a set of values the run may give it, or open, with the reason. Every reader
 * of values says what it knows through these pieces (a variable's sets, a CI matrix, a runner's
 * placeholders, a Makefile value), so the policy asks its questions of one type: which old flags
 * the known values may spell (the automata of glued-flags.ts), and which fields the word gives.
 */

/** What is known of a word (above). */
export interface WordKnowledge {
  readonly word: ShellWord;
  readonly pieces: readonly KnowledgePiece[];
  /** Whether the word passes its caller's words on (`"$@"`, `$1`, make `$(1)`). */
  readonly isCallerWords: boolean;
  /**
   * Whether the word gives many words by definition: all the elements of an array
   * (`"${args[@]}"`), or an open value the shell splits at separators the tool does not follow.
   */
  readonly isManyWords: boolean;
}

/**
 * Whether a word is a list whose length the tool does not know, for sure or most likely more than
 * one: a pattern of files (`specs/*.yaml`), what make gives for `$^` or `$(wildcard …)`. Another
 * open word may be a list too, but mostly is one value (`$SPEC`), so it is not counted as one.
 */
export const isListOfWords = (word: ShellWord, sources: KnowledgeSources): boolean =>
  isFileList(word.raw) || sources.variables.givesList?.(word) === true;

/** What the words of an argv are read with: the variables, the shell, a runner's arguments. */
export interface KnowledgeSources {
  readonly variables: FileVariables;
  /** Whether the shell expands brace lists (`-{x,it}`): bash does, a POSIX `sh` does not. */
  readonly isBraceShell: boolean;
  /** The arguments a runner fills placeholders with, where one does (runner-placeholders.ts). */
  readonly placeholderArgs?: readonly string[] | undefined;
  /**
   * Whether the call graph reads a word as one exact slot through a copy of a parameter
   * (`s="$1"; gen "$s"`, parameter-copies.ts): its callers decide it, as for `"$1"`.
   */
  readonly readsCopiedSlot?: ((word: ShellWord) => boolean) | undefined;
}

/** A value the file does not write in full: it reads other text. */
const EXPANSION_RE = /\$|\{\{|`/;
const QUOTES_ONLY_RE = /^["']*$/;

/** Whether a form gives many words by definition: all of an array's elements, or of `$@`. */
const isManyWordsForm = (form: ParameterForm): boolean =>
  (form.kind === "named" && form.elements !== undefined) ||
  (form.kind === "positional" && form.isAll && form.slot.kind === "from") ||
  form.kind === "open-positional";

/** The variables npm gives a script from the `config` of package.json (`config.flags`). */
const NPM_CONFIG_PREFIX = "npm_package_config_";
const ARITHMETIC_OPEN = "$((";
const SUBSTITUTION_OPENS = ["$(", "`"];
const HOLE_OPENS = ["${{", "{{"];

/** Why an expansion no reader gives a value is open, by its syntax. */
function syntaxReason(raw: string): OpenReason {
  if (raw.startsWith(ARITHMETIC_OPEN)) {
    return "arithmetic";
  }
  if (SUBSTITUTION_OPENS.some((open) => raw.startsWith(open))) {
    return "substitution";
  }
  if (HOLE_OPENS.some((open) => raw.startsWith(open))) {
    return "hole";
  }
  return expandedName(raw)?.startsWith(NPM_CONFIG_PREFIX) === true ? "npm-config" : "parameter";
}

/** A piece of a word as a word of its own, placed where the file writes it. */
function pieceWord(word: ShellWord, piece: Extract<GluedPiece, { kind: "expansion" }>) {
  const end = piece.at + piece.raw.length;
  const { raw } = piece;
  if (word.written === undefined) {
    return {
      start: word.start + piece.at,
      end: word.start + end,
      raw,
      value: raw,
    };
  }
  const written = word.written.slice(piece.at, end);
  const span = writtenSpanOf({ ...word, raw, written });
  return {
    ...span,
    raw,
    value: raw,
    written,
    start: writtenOffset(word, piece.at),
  };
}

/** What an expansion gives: the values of its reference, or open with the reason. */
function expansionPiece(
  piece: Extract<GluedPiece, { kind: "expansion" }>,
  reference: VariableReference | undefined,
  isSplit: boolean,
): KnowledgePiece {
  const { isQuoted } = piece;
  // The shell splits an unquoted value at separators the tool does not follow (`IFS=,`), so
  // the words it gives are unknown even where the value is.
  if (isSplit && !isQuoted) {
    return { kind: "open", reason: "split", isQuoted };
  }
  if (reference === undefined) {
    return { kind: "open", reason: syntaxReason(piece.raw), isQuoted };
  }
  if (reference.open === undefined && !EXPANSION_RE.test(reference.value)) {
    return {
      kind: "values",
      values: reference.alternatives ?? [reference.value],
      isQuoted,
    };
  }
  const isNpm = syntaxReason(piece.raw) === "npm-config";
  return {
    kind: "open",
    reason: isNpm ? "npm-config" : (reference.open ?? "parameter"),
    isQuoted,
  };
}

/** The one expansion of a word that is nothing else but quotes, if it is one. */
function wholeExpansion(pieces: readonly GluedPiece[]) {
  const expansions = pieces.filter((piece) => piece.kind === "expansion");
  const isWhole = pieces.every((piece) => piece.kind !== "text" || QUOTES_ONLY_RE.test(piece.text));
  return expansions.length === 1 && isWhole ? expansions[0] : undefined;
}

/** What a runner's placeholder or a tool's hole gives a word as a whole, if one fills it. */
function filledPieces(word: ShellWord, sources: KnowledgeSources): KnowledgePiece[] | undefined {
  const args = sources.placeholderArgs;
  const fill = args === undefined ? undefined : placeholderFill(word.raw, args);
  if (fill !== undefined) {
    return fill.isKnown
      ? [{ kind: "values", values: [fill.text], isQuoted: false }]
      : [{ kind: "open", reason: "hole", isQuoted: false }];
  }
  const hole = sources.variables.holeAt?.(word);
  if (hole === undefined) {
    return undefined;
  }
  return hole.kind === "open"
    ? [{ kind: "open", reason: "hole", isQuoted: false }]
    : [{ kind: "values", values: hole.texts, isQuoted: false }];
}

/** What the tool knows of a word of the generator's argv (above). */
export function knownWord(word: ShellWord, sources: KnowledgeSources): WordKnowledge {
  const glued = gluedPieces(word.raw);
  const whole = wholeExpansion(glued);
  const raw = whole?.raw ?? "";
  const form = parameterFormOf(raw);
  // One reading of parameter forms (parameter-forms.ts): an inexact one (`${1:+-it}`) is open,
  // but one that gives some of the callers' words as they are is theirs to answer.
  const isCallerWords =
    isExactParameter(raw) ||
    (form.kind === "open-positional" && form.isWhole === true) ||
    makeArgumentOf(raw) !== undefined ||
    sources.readsCopiedSlot?.(word) === true;
  const isArray = isManyWordsForm(form);
  const filled = filledPieces(word, sources);
  if (filled !== undefined) {
    return { word, pieces: filled, isCallerWords, isManyWords: isArray };
  }
  const { variables } = sources;
  const isSplit = variables.splitsAt?.(word) === true;
  const wholeReference = whole === undefined ? undefined : variables.referenceAt(word);
  const pieces = glued.map((piece): KnowledgePiece => {
    if (piece.kind === "text") {
      return piece;
    }
    const reference =
      whole === undefined ? variables.referenceAt(pieceWord(word, piece)) : wholeReference;
    return expansionPiece(piece, reference, isSplit);
  });
  const isSplitOpen = pieces.some((piece) => piece.kind === "open" && piece.reason === "split");
  return { word, pieces, isCallerWords, isManyWords: isArray || isSplitOpen };
}

/** Whether the word is plain text: no piece the run gives. */
export const isLiteral = (knowledge: WordKnowledge): boolean =>
  knowledge.pieces.every((piece) => piece.kind === "text");

/** Whether the word is one expansion and nothing else but quotes (`"$F"`, not `${F}t`). */
export const isWholeExpansion = (knowledge: WordKnowledge): boolean =>
  wholeExpansion(gluedPieces(knowledge.word.raw)) !== undefined;

/** Whether a piece of the word is open. */
export const isOpenWord = (knowledge: WordKnowledge): boolean =>
  knowledge.pieces.some((piece) => piece.kind === "open");

/**
 * Whether the run may give any number of words for a word: an array, or an open value outside
 * quotes, which the shell splits. A value in quotes is one word, whatever it holds.
 */
export const isOpenInNumber = (knowledge: WordKnowledge): boolean =>
  knowledge.isManyWords ||
  knowledge.pieces.some((piece) => piece.kind === "open" && !piece.isQuoted);

/** The reason of the first open piece of a word, if it has one. */
export function openReasonOf(knowledge: WordKnowledge): OpenReason | undefined {
  const open = knowledge.pieces.find((piece) => piece.kind === "open");
  return open?.kind === "open" ? open.reason : undefined;
}

/** The most combinations of the values of a word's pieces that are read one by one. */
const MAX_COMBINATIONS = 64;
const QUOTES_RE = /["']/g;
const BLANKS_RE = /\s+/;

/** The texts the known pieces of a word make, or undefined past MAX_COMBINATIONS. */
function combinedTexts(pieces: readonly KnowledgePiece[]): string[] | undefined {
  let texts = [""];
  for (const piece of pieces) {
    const values =
      piece.kind === "text" ? [piece.text] : piece.kind === "values" ? piece.values : [];
    texts = texts.flatMap((text) => values.map((value) => `${text}${value}`));
    if (texts.length > MAX_COMBINATIONS) {
      return undefined;
    }
  }
  return texts;
}

/**
 * The fields a word with no open piece gives, for each combination of its values: the shell
 * splits the values of unquoted pieces at blanks; undefined past MAX_COMBINATIONS.
 */
export function knownFields(knowledge: WordKnowledge): (readonly string[])[] | undefined {
  if (isLiteral(knowledge)) {
    return [[knowledge.word.value]];
  }
  const isSplit = knowledge.pieces.some((piece) => piece.kind === "values" && !piece.isQuoted);
  const texts = combinedTexts(knowledge.pieces);
  return texts?.map((text) => {
    const unquoted = text.replace(QUOTES_RE, "");
    return isSplit ? unquoted.split(BLANKS_RE).filter((field) => field !== "") : [unquoted];
  });
}

/** The words that a word with no open piece gives, those of a brace list too (`knownFields`). */
export function wordFields(knowledge: WordKnowledge, isBraceShell: boolean) {
  const braces = isBraceShell ? braceFields(knowledge.word.raw) : [];
  return braces.length > 0 ? [braces] : knownFields(knowledge);
}

/** A word's text before its first open piece, without quotes: `--output=` of `--output=$O`. */
export function openPrefix(knowledge: WordKnowledge): string {
  const at = knowledge.pieces.findIndex((piece) => piece.kind !== "text");
  const before = knowledge.pieces.slice(0, at === -1 ? undefined : at);
  return before
    .map((piece) => (piece.kind === "text" ? piece.text : ""))
    .join("")
    .replace(QUOTES_RE, "");
}
