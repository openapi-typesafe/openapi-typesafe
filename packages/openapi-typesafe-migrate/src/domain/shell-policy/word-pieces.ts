import { packageReference } from "../old-package-words.js";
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
const BLANKS_RE = /[ \t\n]+/;
/** The characters that no package name or path holds, for text that bash does not run. */
const NO_NAME_RE = /[\s'"`=;|&<>(){}$\\]+/;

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

/** Whether a text names an original package by its name (`openapi-fetch`, `npm:x@1`). */
const isPackageName = (text: string | undefined): boolean =>
  text !== undefined && PACKAGE_RENAMES.has(packageReference(text).name);

/** Whether a folder's name is a package name with an expansion glued after it. */
const isGluedPackageFolder = (folder: readonly WordPiece[]): boolean =>
  hasExpansion(folder) && PACKAGE_RENAMES.has(textBeforeExpansion(folder));

/**
 * Whether a path names an original package: the generator's binary as its name
 * (`$(npm bin)/openapi-typescript`), a folder of the package after `node_modules` or after a
 * folder that one expansion gives (`$(NM)/openapi-fetch`, which may be `node_modules`), or a
 * folder whose name is a package's with an expansion glued to it (`openapi-typescript$(V)/x`,
 * ADR-015): the tool cannot tell which folder that is.
 */
function pathNamesOldPackage(folders: readonly WordPiece[][], name: string): boolean {
  if (name === GENERATOR_COMMAND || folders.some(isGluedPackageFolder)) {
    return true;
  }
  const texts = [...folders.map(textOf), name];
  return texts.some((text, index) => {
    const before = folders[index - 1];
    const isAfterFolder =
      before !== undefined &&
      (isLoneExpansion(before) || (textOf(before)?.endsWith(NODE_MODULES) ?? false));
    return text !== undefined && PACKAGE_RENAMES.has(text) && isAfterFolder;
  });
}

/**
 * Whether a word names an original package. The name of a path is its last segment: an
 * expansion glued after a name ends it (`openapi-typescript$(V)` runs the generator when `V` is
 * empty), and the name after an expansion glued before it counts too (`$(X)openapi-typescript`
 * may be the generator). A word that is no path names a package by its name. Glue is read on
 * the pieces, so no expansion is ever taken for text.
 */
export function piecesNameOldPackage(pieces: readonly WordPiece[]): boolean {
  const segments = pathSegments(pieces);
  const folders = segments.slice(0, -1);
  const last = segments.at(-1) as WordPiece[];
  const name = textBeforeExpansion(last);
  const isNamed = folders.length === 0 ? isPackageName(name) : pathNamesOldPackage(folders, name);
  if (isNamed) {
    return true;
  }
  const firstText = last.findIndex((piece) => piece.kind === "text");
  const afterLeading = firstText > 0 ? textBeforeExpansion(last.slice(firstText)) : "";
  return afterLeading !== "" && isPackageName(afterLeading);
}

/** The pieces split at each run of blanks in their text: the words a command line holds. */
export function blankSeparated(pieces: readonly WordPiece[]): WordPiece[][] {
  const words: WordPiece[][] = [[]];
  for (const piece of pieces) {
    const parts = piece.kind === "text" ? piece.text.split(BLANKS_RE) : [undefined];
    parts.forEach((part, index) => {
      if (index > 0) {
        words.push([]);
      }
      if (part !== "") {
        (words.at(-1) as WordPiece[]).push(
          part === undefined ? piece : { kind: "text", text: part },
        );
      }
    });
  }
  return words.filter((word) => word.length > 0);
}

/** Whether some pieces hold a blank: a word with a command line in it. */
export const hasBlank = (pieces: readonly WordPiece[]): boolean =>
  pieces.some((piece) => piece.kind === "text" && BLANKS_RE.test(piece.text));

/**
 * The runs of a word's text between the characters that no package path holds (blanks, quotes,
 * backquotes, `=`, `$`, operators) and its expansions: in text that bash does not run, quotes
 * and operators may be anything, so every such run may be a word of the line.
 */
function nameRuns(pieces: readonly WordPiece[]): string[] {
  return pieces.flatMap((piece) => (piece.kind === "text" ? piece.text.split(NO_NAME_RE) : []));
}

/**
 * Whether text that bash does not run names an original package anywhere in a word: as the
 * policy reads the word, or in any run of it between characters no package path holds, as a
 * name or as any segment of a path (`openapi-typescript/x`). Such text is never silent
 * (ADR-048), so the rule is wide: it decides nothing that bash runs.
 */
export function unreadNamesOldPackage(pieces: readonly WordPiece[]): boolean {
  return (
    piecesNameOldPackage(pieces) ||
    nameRuns(pieces).some((run) => run.split(PATH_SEPARATOR).some(isPackageName))
  );
}
