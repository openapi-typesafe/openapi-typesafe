import { namesOldPackage } from "../old-package-words.js";
import { GENERATOR_COMMAND, PACKAGE_RENAMES } from "../package-names.js";
import type { SingleQuotedPart, WordPart } from "../shell-lexer/word-parts.js";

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
const NODE_MODULES = "node_modules";

/**
 * The pieces of single quotes: their text, and the holes in it. The quotes keep a `$` literal
 * only for the shell that takes them off; a hole is an expansion of a layer outside it.
 */
function singleQuotedPieces(text: string, part: SingleQuotedPart): WordPiece[] {
  const pieces: WordPiece[] = [];
  let copied = part.body.start;
  for (const hole of part.holes) {
    pieces.push({ kind: "text", text: text.slice(copied, hole.span.start) }, { kind: "expansion" });
    copied = hole.span.end;
  }
  pieces.push({ kind: "text", text: text.slice(copied, part.body.end) });
  return pieces;
}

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
        return singleQuotedPieces(text, part);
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

/** The text of pieces that hold no expansion, or undefined. */
function textOf(pieces: readonly WordPiece[]): string | undefined {
  return hasExpansion(pieces)
    ? undefined
    : pieces.map((piece) => (piece.kind === "text" ? piece.text : "")).join("");
}

/** The pieces split at each `/` of their text: the segments of a path, the name last. */
function pathSegments(pieces: readonly WordPiece[]): WordPiece[][] {
  const segments: WordPiece[][] = [[]];
  for (const piece of pieces) {
    const parts = piece.kind === "text" ? piece.text.split(PATH_SEPARATOR) : [undefined];
    parts.forEach((part, index) => {
      if (index > 0) {
        segments.push([]);
      }
      if (part !== "") {
        const segment = segments.at(-1) as WordPiece[];
        segment.push(part === undefined ? piece : { kind: "text", text: part });
      }
    });
  }
  return segments;
}

/** The pieces after the last `/` of their text: the name of the program a path runs. */
export const lastSegment = (pieces: readonly WordPiece[]): WordPiece[] =>
  pathSegments(pieces).at(-1) as WordPiece[];

/** The text of the pieces before their first expansion, or all of it without one. */
function textBeforeExpansion(pieces: readonly WordPiece[]): string {
  const at = pieces.findIndex((piece) => piece.kind === "expansion");
  return textOf(at === -1 ? pieces : pieces.slice(0, at)) as string;
}

const isLoneExpansion = (segment: readonly WordPiece[]): boolean =>
  segment.length === 1 && segment[0]?.kind === "expansion";

/**
 * Whether a path whose folders hold expansions names an original package: a folder of it after
 * a folder that one expansion gives (`$(NM)/openapi-fetch`, which may be `node_modules`) or after
 * `node_modules`, or the generator's binary as its name (`$(npm bin)/openapi-typescript`).
 */
function expandedPathNamesOldPackage(folders: readonly WordPiece[][], name: string): boolean {
  const texts = [...folders.map(textOf), name];
  return (
    name === GENERATOR_COMMAND ||
    texts.some((text, index) => {
      const before = folders[index - 1];
      const isPackage = text !== undefined && PACKAGE_RENAMES.has(text);
      const isAfterFolder =
        before !== undefined &&
        (isLoneExpansion(before) || (textOf(before)?.endsWith(NODE_MODULES) ?? false));
      return isPackage && isAfterFolder;
    })
  );
}

/** Whether a path of `folders` and the text `name` of its last segment names an old package. */
function pathNamesOldPackage(folders: readonly WordPiece[][], name: string): boolean {
  const folderTexts = folders.map(textOf);
  if (folderTexts.every((text) => text !== undefined)) {
    return namesOldPackage([...folderTexts, name].join(PATH_SEPARATOR));
  }
  return expandedPathNamesOldPackage(folders, name);
}

/**
 * Whether a word names an original package (`namesOldPackage`). The name of a path is its last
 * segment: an expansion glued after a name ends it (`openapi-typescript$(V)` runs the generator
 * when `V` is empty), and the name after an expansion glued before it counts too
 * (`$(X)openapi-typescript` may be the generator). An expansion in a folder of the path leaves
 * the path a path (`$NODE_BIN/openapi-typescript`, `/opt/$(V)/openapi-typescript$(W)`). Glue
 * is read on the pieces, so no expansion is ever taken for text.
 */
export function piecesNameOldPackage(pieces: readonly WordPiece[]): boolean {
  const segments = pathSegments(pieces);
  const folders = segments.slice(0, -1);
  const last = segments.at(-1) as WordPiece[];
  if (pathNamesOldPackage(folders, textBeforeExpansion(last))) {
    return true;
  }
  const firstText = last.findIndex((piece) => piece.kind === "text");
  const afterLeading = firstText > 0 ? textBeforeExpansion(last.slice(firstText)) : "";
  return afterLeading !== "" && namesOldPackage(afterLeading);
}
