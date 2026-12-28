import { FLAG_RENAMES } from "../package-names.js";
import { type ParameterForm, parameterFormOf } from "../shell-lexer/parameter-forms.js";
import { braceOldFlags } from "./brace-flags.js";
import { gluedFlags } from "./glued-flags.js";
import { gluedPieces } from "./glued-pieces.js";
import type { KnowledgePiece } from "./knowledge-pieces.js";
import type { WordKnowledge } from "./word-knowledge.js";

/**
 * The old flags the known pieces of a word may spell (ADR-048, "Fail closed"): `${F}t` with
 * `F=-i`, `$F` with `F="x -it"`, a matrix value, a runner's argument, the default of a
 * positional parameter, the words of bash brace lists. They are the variable's, or the list's,
 * to rename where they are written, so a word that spells one refuses the rename of its command.
 */

/** An open piece read as no value, which finds the flags the known values spell alone. */
const NO_VALUE: KnowledgePiece = {
  kind: "values",
  values: [],
  isQuoted: false,
};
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

/** A text the shell reads as it is: in single quotes. */
const quoted = (text: string): string =>
  `${SINGLE_QUOTE}${text.replaceAll(SINGLE_QUOTE, QUOTED_SINGLE_QUOTE)}${SINGLE_QUOTE}`;

/**
 * The old flags a word with brace lists gives once each expansion has its one value: the word
 * as written, its quotes and escapes kept (`-{x\,it}` is no list), with each value put in
 * quotes, which the shell does not expand braces in; undefined when an expansion has no one
 * value, so the lists may make any flag.
 */
function braceFlags(knowledge: WordKnowledge): string[] | undefined {
  const { raw } = knowledge.word;
  const expansions = gluedPieces(raw).filter((piece) => piece.kind === "expansion");
  const known = knowledge.pieces.filter((piece) => piece.kind !== "text");
  let written = "";
  let from = 0;
  for (const [index, expansion] of expansions.entries()) {
    const piece = known[index];
    if (piece?.kind !== "values" || piece.values.length !== 1) {
      return undefined;
    }
    written += `${raw.slice(from, expansion.at)}${quoted(piece.values[0] ?? "")}`;
    from = expansion.at + expansion.raw.length;
  }
  return braceOldFlags(`${written}${raw.slice(from)}`);
}

/**
 * A positional parameter with an operator's word (`"${1:--it}"`, `${@-x}`, `${1:+-it}`): the
 * shell may give the generator that word in place of the caller's (ADR-048, twenty-first
 * review). The one reading of parameter forms (parameter-forms.ts) gives the word; a word that
 * holds more expansions (`${1-${2:--it}}`) is read again.
 */
const BLANKS_RE = /\s+/;
const VALUE_SEPARATOR = "=";
/** No more levels of expansions inside an operator's word than a person writes. */
const MAX_NESTED_WORDS = 8;

/** The word a parameter form may give in place of the caller's words, if it has one. */
function operatorWordOf(form: ParameterForm): string | undefined {
  switch (form.kind) {
    case "positional-default":
      return form.fallback;
    case "open-positional":
      return form.word;
    case "positional":
    case "named":
    case "other":
      return undefined;
  }
}

/** The old flags the operator words of a word's positional parameters hold. */
function defaultFlags(raw: string, depth = 0): string[] {
  const words = gluedPieces(raw).flatMap((piece) => {
    const word =
      piece.kind === "expansion" ? operatorWordOf(parameterFormOf(piece.raw)) : undefined;
    return word === undefined ? [] : [word];
  });
  const own = words
    .flatMap((word) => word.split(BLANKS_RE))
    .map((word) => word.split(VALUE_SEPARATOR, 1)[0] as string)
    .filter((flag) => FLAG_RENAMES.has(flag));
  const nested = depth < MAX_NESTED_WORDS ? words.flatMap((w) => defaultFlags(w, depth + 1)) : [];
  return [...own, ...nested];
}

/** The old flags a word may give, and whether its brace lists may make any flag. */
export interface SpelledFlags {
  readonly flags: readonly string[];
  readonly isBraceOpen: boolean;
}

const QUOTES_ONLY_RE = /^["']*$/;

/**
 * Whether the open pieces of a word glued to other pieces may spell an old flag (`${F}t`, `$A$B`)
 * that no piece holds alone. A word that is one open expansion as a whole (`"$SPEC"`) is read by
 * the argv rule instead: there the open value is the spec, the risk the ADR names.
 */
export function mayGlueFlag(knowledge: WordKnowledge): boolean {
  const { pieces } = knowledge;
  const expansions = pieces.filter((piece) => piece.kind !== "text").length;
  const hasText = pieces.some((piece) => piece.kind === "text" && !QUOTES_ONLY_RE.test(piece.text));
  const isGlued = expansions > 1 || (expansions === 1 && hasText);
  return isGlued && gluedFlags(pieces).length > 0;
}

/**
 * A piece as glued flags read it: an open piece as no value, and known values with each of their
 * words too. A reader may join values it does not tell apart into one (make's sets in `ifdef`
 * give ` -i  -x`), and any of those words may stand next to the text (`$(F)t` gives `-it`).
 */
function gluedPiece(piece: KnowledgePiece): KnowledgePiece {
  if (piece.kind !== "values") {
    return piece.kind === "open" ? NO_VALUE : piece;
  }
  const words = piece.values.flatMap((value) => value.split(BLANKS_RE).filter(Boolean));
  return { ...piece, values: [...new Set([...piece.values, ...words])] };
}

/** The old flags the known pieces of a word spell (above), each once. */
export function spelledFlags(knowledge: WordKnowledge, isBraceShell: boolean): SpelledFlags {
  const { pieces, word } = knowledge;
  const isBraced =
    isBraceShell && pieces.some((piece) => piece.kind === "text" && hasBraceList(piece.text));
  const braces = isBraced ? braceFlags(knowledge) : [];
  // A word of text alone writes its flags itself, which the readers of flags rename.
  const hasValues = pieces.some((piece) => piece.kind === "values");
  const known = hasValues ? gluedFlags(pieces.map(gluedPiece)) : [];
  const flags = [...new Set([...known, ...(braces ?? []), ...defaultFlags(word.raw)])];
  return { flags, isBraceOpen: braces === undefined };
}
