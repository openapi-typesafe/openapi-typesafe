import type { Finding, Locate } from "../argument-findings.js";
import type { FileVariables } from "../file-variables.js";
import type { ShellWord } from "../shell-word-parts.js";
import { writtenOffset, writtenSpanOf } from "../word-places.js";
import { braceOldFlags } from "./brace-flags.js";
import { type FlagPiece, gluedFlags } from "./glued-flags.js";
import { type GluedPiece, gluedPieces } from "./glued-pieces.js";

/**
 * A word that glues variables to text (`${F}t`, `-$F`, `"${F}t"`, `-$1`, make `$(F)t`) may spell
 * an old flag that no piece holds alone. Each variable is read as the values the file gives it
 * (each word of its value, which may stand next to the text), or as any text where the run gives
 * it (glued-flags.ts). Known values that spell a flag give a `flags-in-variable` step at the
 * word; a flag only an open variable may spell blocks the rename as an unknown variable does. A
 * whole variable and a matrix word are read by their own readers (unknown-flag-words.ts).
 */

const BLANKS_RE = /\s+/;
const QUOTES_ONLY_RE = /^["']*$/;
/** A value the file does not write in full: it reads other text. */
const EXPANSION_RE = /\$|\{\{|`/;
const SINGLE_QUOTE = "'";
const QUOTED_SINGLE_QUOTE = "'\\''";
/** A pair of braces with no other braces inside, which is a brace list when it holds one. */
const BRACES_RE = /\{[^{}]*\}/g;
const LIST_COMMA = ",";
const RANGE_DOTS = "..";

/** Whether a text holds a brace list: `{a,b}` or `{a..c}`. */
const hasBraceList = (text: string): boolean =>
  [...text.matchAll(BRACES_RE)].some(
    ([braces]) => braces.includes(LIST_COMMA) || braces.includes(RANGE_DOTS),
  );

/** A piece of a word as a word of its own, placed where the file writes it. */
function pieceWord(word: ShellWord, piece: Extract<GluedPiece, { kind: "expansion" }>) {
  const end = piece.at + piece.raw.length;
  const { raw } = piece;
  if (word.written === undefined) {
    return { start: word.start + piece.at, end: word.start + end, raw, value: raw };
  }
  const written = word.written.slice(piece.at, end);
  const span = writtenSpanOf({ ...word, raw, written });
  return { ...span, raw, value: raw, written, start: writtenOffset(word, piece.at) };
}

/** What an expansion of the word may be: the words of its known value, or open. */
function expansionPiece(
  word: ShellWord,
  piece: Extract<GluedPiece, { kind: "expansion" }>,
  variables: FileVariables,
): FlagPiece {
  const reference = variables.referenceAt(pieceWord(word, piece));
  const isOpen =
    reference === undefined ||
    reference.isOpen === true ||
    reference.isSetOutside === true ||
    EXPANSION_RE.test(reference.value);
  if (reference === undefined || isOpen) {
    return { kind: "open" };
  }
  if (reference.alternatives !== undefined) {
    return { kind: "values", values: reference.alternatives };
  }
  // Values the reader does not tell apart: each word may stand next to the text.
  const words = reference.value.split(BLANKS_RE).filter((value) => value !== "");
  return { kind: "values", values: words.length === 0 ? [""] : words };
}

/** A text the shell reads as it is: in single quotes. */
const quoted = (text: string): string =>
  `${SINGLE_QUOTE}${text.replaceAll(SINGLE_QUOTE, QUOTED_SINGLE_QUOTE)}${SINGLE_QUOTE}`;

/**
 * The old flags a word with brace lists gives once each variable has its one value: the values
 * are put in quotes, which the shell does not expand braces in; undefined when a variable has
 * no one value, so the word may give any flag.
 */
function braceFlags(pieces: readonly GluedPiece[], read: readonly FlagPiece[]) {
  let raw = "";
  for (const [index, piece] of pieces.entries()) {
    const flagPiece = read[index];
    if (piece.kind === "text") {
      raw += piece.text;
    } else if (flagPiece?.kind === "values" && flagPiece.values.length === 1) {
      raw += quoted(flagPiece.values[0] ?? "");
    } else {
      return undefined;
    }
  }
  return braceOldFlags(raw);
}

/** The finding of a word whose glued pieces may spell old flags, or none. */
function gluedFinding(word: ShellWord, flags: readonly string[], isOpen: boolean, locate: Locate) {
  const blockerSpan = writtenSpanOf(word);
  if (isOpen) {
    return [{ offset: word.start, blockerSpan, blockerValue: "unknown" as const }];
  }
  const location = locate(word.start);
  const manualStep = { kind: "flags-in-variable", location, variable: word.raw, flags } as const;
  return [{ offset: word.start, manualStep, blockerSpan }];
}

/**
 * What the words after the generator are read with: the variables, and whether the shell
 * expands brace lists (a POSIX `sh` does not: `-{x,it}` is one word there).
 */
export interface FlagWordContext {
  readonly variables: FileVariables;
  readonly isBraceShell: boolean;
  /** The arguments a runner fills placeholders with, where one does (runner-placeholders.ts). */
  readonly placeholderArgs?: readonly string[] | undefined;
}

/** The finding of a word that glues variables to text into an old flag (above), or none. */
export function gluedFlagWords(
  word: ShellWord,
  { variables, isBraceShell }: FlagWordContext,
  locate: Locate,
): Finding[] {
  const pieces = gluedPieces(word.raw);
  const expansions = pieces.filter((piece) => piece.kind === "expansion").length;
  // Quotes are quoting, no text: `"$@"` and `"$F"` are whole words, which other readers read.
  const hasText = pieces.some((piece) => piece.kind === "text" && !QUOTES_ONLY_RE.test(piece.text));
  const isGlued = expansions > 1 || (expansions === 1 && hasText);
  if (!isGlued || variables.holeValuesAt?.(word) !== undefined) {
    return [];
  }
  const read = pieces.map((piece) =>
    piece.kind === "text" ? piece : expansionPiece(word, piece, variables),
  );
  const hasBraces =
    isBraceShell && pieces.some((piece) => piece.kind === "text" && hasBraceList(piece.text));
  if (hasBraces) {
    const flags = braceFlags(pieces, read);
    return flags === undefined || flags.length > 0
      ? gluedFinding(word, flags ?? [], flags === undefined, locate)
      : [];
  }
  const known = gluedFlags(read.map((piece) => (piece.kind === "open" ? EMPTY : piece)));
  const flags = known.length > 0 ? known : gluedFlags(read);
  return flags.length === 0 ? [] : gluedFinding(word, flags, known.length === 0, locate);
}

/** An open piece read as no value, which finds the flags the known values spell alone. */
const EMPTY: FlagPiece = { kind: "values", values: [] };
