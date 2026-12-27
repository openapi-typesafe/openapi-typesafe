import type { Finding, Locate } from "../argument-findings.js";
import { type SourceMap, sourceOffset, sourceRange } from "../source/source-map.js";
import type { Span } from "../source/span.js";
import type { WordSpan } from "../word-places.js";

/**
 * A word span of a derived text, placed in the Source. A word across a seam of the text (a value
 * make pastes ends inside it: `npx 'openapi-` in the value, `typescript'` in the recipe) is named
 * by its pieces, each as the Source writes it, quotes included, not by the Source between them
 * and not by its characters joined as if written in one place. Elsewhere a word named by the
 * offset of each character keeps them.
 */
export function placedWordSpan(derived: DerivedText, wordSpan: WordSpan): WordSpan {
  const { map, seams } = derived;
  const cuts = seams.filter((seam) => seam > wordSpan.start && seam < wordSpan.end);
  if (cuts.length > 0) {
    const { start, end } = quotedSpan(derived.text, wordSpan);
    return piecesWordSpan(map, [start, ...cuts, end]);
  }
  const placed = sourceRange(map, wordSpan);
  const written = wordSpan.written?.map((offset) => sourceOffset(map, offset));
  return written === undefined ? placed : { ...placed, written };
}

/** A derived text, the map to its Source, and where pasted text starts and ends in it. */
export interface DerivedText {
  readonly text: string;
  readonly map: SourceMap;
  readonly seams: readonly number[];
}

const QUOTES = new Set(["'", '"']);

/**
 * A span widened over the quotes that enclose it: a rename that cannot be made names the name
 * inside them (`openapi-typescript`), and the user changes the word as written (`'openapi-`).
 */
function quotedSpan(text: string, span: Span): Span {
  const before = text[span.start - 1];
  const isQuoted = before !== undefined && QUOTES.has(before) && text[span.end] === before;
  return isQuoted ? { start: span.start - 1, end: span.end + 1 } : span;
}

/** A word span named by the Source of each piece between `cuts` of the derived text. */
function piecesWordSpan(map: SourceMap, cuts: readonly number[]): WordSpan {
  const pieces = [];
  for (let index = 1; index < cuts.length; index++) {
    const piece = sourceRange(map, {
      start: cuts[index - 1] as number,
      end: cuts[index] as number,
    });
    if (piece.end > piece.start) {
      pieces.push(piece);
    }
  }
  const first = pieces[0] ?? { start: sourceOffset(map, cuts[0] as number), end: 0 };
  const last = pieces.at(-1) ?? { ...first, end: first.start };
  return { start: first.start, end: last.end, pieces };
}

/**
 * A finding whose step names a word written in pieces in more than one place, with each piece
 * and its place, so the user finds every part of the word to change. A flag's step names the
 * flag, not a word of the Source, so it keeps no word span.
 */
export function piecedFinding(finding: Finding, source: string, locate: Locate): Finding {
  const { manualStep, wordSpan, ...rest } = finding;
  const kind = manualStep?.kind;
  if (wordSpan?.pieces === undefined || (kind !== "old-name-in-command" && kind !== "split-flag")) {
    return finding;
  }
  const pieces = wordSpan.pieces.map((piece) => ({
    text: source.slice(piece.start, piece.end),
    location: locate(piece.start),
  }));
  const isOnePlace = pieces.every(({ location }) => location === pieces[0]?.location);
  const named = isOnePlace ? manualStep : { ...manualStep, pieces };
  return kind === "split-flag" ? { ...rest, manualStep: named } : { ...finding, manualStep: named };
}
