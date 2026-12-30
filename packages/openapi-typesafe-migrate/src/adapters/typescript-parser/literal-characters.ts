import ts from "@typescript/typescript6";
import type { PlacedCharacters } from "../../domain/source/embedded-script.js";

/**
 * The characters of a string literal of JavaScript, each with where the file writes it, as the
 * edits of a command inside the literal need: an escape (`\"`, `\u002d`) is one piece.
 */

/** An escape, a line break (a template reads each as a line feed), or a character. */
const PIECE_RE = /\\(?:x[\da-f]{2}|u\{[\da-f]+\}|u[\da-f]{4}|\r\n|[\s\S])|\r\n|[\s\S]/gi;
const HEX_RE = /^\\[xu]\{?([\da-f]+)\}?$/i;
const HEX_BASE = 16;
const LINE_FEED = "\n";
const BACKSLASH = "\\";
/** The common escapes; a literal with a rarer one is a value nobody reads (below). */
const SIMPLE_ESCAPES: ReadonlyMap<string, string> = new Map([
  ["n", LINE_FEED],
  ["t", "\t"],
  ["r", "\r"],
]);
const LINE_BREAKS: ReadonlySet<string> = new Set([LINE_FEED, "\r", "\r\n", "\u2028", "\u2029"]);

/** The value of a piece as the literal writes it. */
function pieceValue(piece: string): string {
  if (!piece.startsWith(BACKSLASH)) {
    return piece === "\r\n" || piece === "\r" ? LINE_FEED : piece;
  }
  const hex = HEX_RE.exec(piece)?.[1];
  if (hex !== undefined) {
    return String.fromCodePoint(Number.parseInt(hex, HEX_BASE));
  }
  const escaped = piece.slice(1);
  // An escaped line break joins two lines and writes nothing.
  return LINE_BREAKS.has(escaped) ? "" : (SIMPLE_ESCAPES.get(escaped) ?? escaped);
}

/** A string, or a piece of a template between its holes. */
export type LiteralNode =
  ts.StringLiteralLike | ts.TemplateHead | ts.TemplateMiddle | ts.TemplateTail;

/** How many characters close a literal or a piece of a template: a quote, or `${`. */
const closeWidth = (node: ts.Node): number =>
  ts.isTemplateHead(node) || ts.isTemplateMiddle(node) ? 2 : 1;

/**
 * The characters of a literal, or of a piece of a template between its holes. Undefined where its
 * pieces do not give the value that the parser read (a rare escape), so no edit rests on a guess.
 */
export function literalCharacters(
  node: LiteralNode,
  file: ts.SourceFile,
): PlacedCharacters | undefined {
  const start = node.getStart(file) + 1;
  const written = file.text.slice(start, node.getEnd() - closeWidth(node));
  const values: string[] = [];
  const offsets: number[] = [];
  const ends: number[] = [];
  for (const { 0: piece, index } of written.matchAll(PIECE_RE)) {
    const value = pieceValue(piece);
    const at = start + index;
    for (let unit = 0; unit < value.length; unit += 1) {
      offsets.push(at);
      ends.push(at + piece.length);
    }
    values.push(value);
  }
  const text = values.join("");
  return text === node.text ? { text, offsets, ends } : undefined;
}
