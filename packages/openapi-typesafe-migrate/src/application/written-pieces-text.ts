import type { WrittenPiece } from "../domain/migration-findings.js";

/**
 * The text of a word or flag that make builds from pieces written in different places (a pasted
 * value ends inside it): each piece quoted with its place, so the user finds every part.
 */

const SPLIT_FLAG_NOTE =
  "is an old flag of the generator that quotes split where it is written, so it was kept: rename";
const PIECED_FLAG_NOTE =
  "which make joins from text written in different places, so it was kept: rename";

/** Pieces of a word, each quoted with its place. */
const piecesText = (pieces: readonly WrittenPiece[]): string =>
  `built of ${pieces.map(({ text, location }) => `"${text}" (${location})`).join(" and ")}`;

/** A word a step names: quoted, or the word built of its pieces. */
export const namedWord = ({
  word,
  pieces,
}: {
  word: string;
  pieces?: readonly WrittenPiece[];
}): string => (pieces === undefined ? `"${word}"` : `the word ${piecesText(pieces)}`);

/** Why a flag whose characters are not written in one piece was kept. */
export const splitFlagNote = (pieces: readonly WrittenPiece[] | undefined): string =>
  pieces === undefined
    ? SPLIT_FLAG_NOTE
    : `is an old flag of the generator, ${piecesText(pieces)}, ${PIECED_FLAG_NOTE}`;
