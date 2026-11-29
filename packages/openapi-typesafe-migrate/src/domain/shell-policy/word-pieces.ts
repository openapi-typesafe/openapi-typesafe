import { maskedExpansion } from "../expansion-masks.js";
import { namesOldPackage } from "../old-package-words.js";
import type { WordPart } from "../shell-lexer/word-parts.js";

/**
 * A word as the policy of ADR-048 reads it: the text the shell keeps of its quotes and escapes,
 * and its expansions, in order. Glue is a fact about neighbouring pieces, so a name glued to an
 * expansion is found the same way whatever the quotes, escapes or kind of the expansion.
 */

export type WordPiece =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "expansion" };

const BACKSLASH_WIDTH = 1;
const LINE_BREAK = "\n";
const PATH_SEPARATOR = "/";
/** One expansion in a masked value: `$` and a character no text holds (expansion-masks.ts). */
const MASK = maskedExpansion(2);

/** The pieces of some parts of a word, from `from` (an offset of the text) on. */
export function wordPieces(text: string, parts: readonly WordPart[], from = 0): WordPiece[] {
  return parts.flatMap((part): WordPiece[] => {
    const start = Math.max(part.span.start, from);
    if (part.span.end <= from) {
      return [];
    }
    switch (part.kind) {
      case "literal":
        return [{ kind: "text", text: text.slice(start, part.span.end) }];
      case "escape": {
        const escaped = text.slice(part.span.start + BACKSLASH_WIDTH, part.span.end);
        return escaped === LINE_BREAK ? [] : [{ kind: "text", text: escaped }];
      }
      case "single-quoted":
        return [{ kind: "text", text: text.slice(part.body.start, part.body.end) }];
      case "double-quoted":
        return wordPieces(text, part.parts, from);
      default:
        return [{ kind: "expansion" }];
    }
  });
}

/** Whether some pieces hold an expansion. */
export const hasExpansion = (pieces: readonly WordPiece[]): boolean =>
  pieces.some((piece) => piece.kind === "expansion");

/** The pieces as one value, each expansion masked. */
export const maskedValue = (pieces: readonly WordPiece[]): string =>
  pieces.map((piece) => (piece.kind === "text" ? piece.text : MASK)).join("");

/** The pieces after the last `/` of their text: the name of the program a path runs. */
export function lastSegment(pieces: readonly WordPiece[]): WordPiece[] {
  const at = pieces.findLastIndex(
    (piece) => piece.kind === "text" && piece.text.includes(PATH_SEPARATOR),
  );
  const cut = pieces[at];
  if (cut?.kind !== "text") {
    return [...pieces];
  }
  const tail = cut.text.slice(cut.text.lastIndexOf(PATH_SEPARATOR) + 1);
  return [...(tail === "" ? [] : [{ kind: "text", text: tail } as const]), ...pieces.slice(at + 1)];
}

/** The text of the pieces before their first expansion, or all of it without one. */
function textBeforeExpansion(pieces: readonly WordPiece[]): string {
  const at = pieces.findIndex((piece) => piece.kind === "expansion");
  return maskedValue(at === -1 ? pieces : pieces.slice(0, at));
}

/**
 * Whether a word names an original package (`namesOldPackage`). The name of a path is its last
 * segment: an expansion glued after a name ends it (`openapi-typescript$(V)` runs the generator
 * when `V` is empty), and the name after an expansion glued before it counts too
 * (`$(X)openapi-typescript` may be the generator). An expansion in a folder of the path leaves
 * the path a path (`$NODE_BIN/openapi-typescript`, `/opt/$(V)/openapi-typescript$(W)`).
 */
export function piecesNameOldPackage(pieces: readonly WordPiece[]): boolean {
  const last = lastSegment(pieces);
  if (!hasExpansion(last)) {
    return namesOldPackage(maskedValue(pieces));
  }
  const whole = maskedValue(pieces);
  const folder = whole.slice(0, whole.length - maskedValue(last).length);
  const firstText = last.findIndex((piece) => piece.kind === "text");
  const afterLeading = firstText > 0 ? textBeforeExpansion(last.slice(firstText)) : "";
  const names = [folder + textBeforeExpansion(last), afterLeading];
  return names.some((name) => name !== "" && namesOldPackage(name));
}
