import { withoutWindowsSuffix } from "../command-roles.js";
import { packageReference } from "../old-package-words.js";
import { GENERATOR_COMMAND, namesGeneratorPart, PACKAGE_RENAMES } from "../package-names.js";
import { decodeAnsiC } from "../shell-lexer/ansi-c.js";
import type { SingleQuotedPart, WordPart } from "../shell-lexer/word-parts.js";
import type { Span } from "../source/span.js";

/**
 * A word as the policy of ADR-048 reads it: the text the shell keeps of its quotes and escapes,
 * and its expansions, in order. Glue is a fact about neighbouring pieces, so a name glued to an
 * expansion is found the same way whatever the quotes, escapes or kind of the expansion.
 */

export type WordPiece =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "expansion"; readonly span?: Span };

const BACKSLASH = "\\";
const BACKSLASH_WIDTH = BACKSLASH.length;
const LINE_BREAK = "\n";
/**
 * The separators of path segments: `/`, and a `\` the shell keeps (quoted or escaped), which
 * separates folders where a Windows shell runs the text (a just `windows-shell`, cmd.exe in a
 * CI step). A name after either may be the generator, so either ends a folder.
 */
const PATH_SEPARATOR_RE = /[/\\]/;
const NODE_MODULES = "node_modules";
const BLANKS_RE = /[ \t\n]+/;
/** A URL scheme (`https://`): a word that starts with one is an address, not a path. */
const URL_SCHEME_RE = /^[A-Za-z][\w+.-]*:\/\//;

/**
 * The pieces of single quotes: their text, and the holes in it. The quotes keep a `$` literal
 * only for the shell that takes them off; a hole is an expansion of a layer outside it.
 */
function singleQuotedPieces(text: string, part: SingleQuotedPart): WordPiece[] {
  // Bash decodes the escapes of `$'…'` (ansi-c.ts), so its pieces are the text bash runs.
  const textOf = (start: number, end: number): string =>
    part.isAnsiC ? decodeAnsiC(text.slice(start, end)) : text.slice(start, end);
  const pieces: WordPiece[] = [];
  let copied = part.body.start;
  for (const hole of part.holes) {
    pieces.push({ kind: "text", text: textOf(copied, hole.span.start) }, { kind: "expansion" });
    copied = hole.span.end;
  }
  pieces.push({ kind: "text", text: textOf(copied, part.body.end) });
  return pieces;
}

/**
 * The pieces of some parts of a word, from `from` (an offset of the text) on. In a Windows path
 * (program-paths.ts) an escape keeps its `\`, which separates folders there.
 */
export function wordPieces(
  text: string,
  parts: readonly WordPart[],
  from = 0,
  isWindowsPath = false,
): WordPiece[] {
  return parts.flatMap((part): WordPiece[] => {
    const start = Math.max(part.span.start, from);
    if (part.span.end <= from) {
      return [];
    }
    switch (part.kind) {
      case "literal":
        return [{ kind: "text", text: text.slice(start, part.span.end) }];
      case "escape": {
        // A backslash that ends the text escapes nothing: bash keeps it. One that the lexer cut
        // before a hole escapes the first character of the hole's value, which is no text here.
        const isLone =
          part.span.end - part.span.start === BACKSLASH_WIDTH && part.span.end >= text.length;
        const escaped = isLone
          ? BACKSLASH
          : text.slice(part.span.start + BACKSLASH_WIDTH, part.span.end);
        const kept = isWindowsPath ? `${BACKSLASH}${escaped}` : escaped;
        return escaped === LINE_BREAK ? [] : [{ kind: "text", text: kept }];
      }
      case "single-quoted":
        return singleQuotedPieces(text, part);
      case "double-quoted":
        return wordPieces(text, part.parts, from, isWindowsPath);
      default:
        return [{ kind: "expansion", span: part.span }];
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

/** The pieces split at each separator of their text: the segments of a path, the name last. */
function pathSegments(pieces: readonly WordPiece[]): WordPiece[][] {
  const segments: WordPiece[][] = [[]];
  for (const piece of pieces) {
    const parts = piece.kind === "text" ? piece.text.split(PATH_SEPARATOR_RE) : [undefined];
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
  if (withoutWindowsSuffix(name) === GENERATOR_COMMAND || folders.some(isGluedPackageFolder)) {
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
  const [first] = pieces;
  if (first?.kind === "text" && URL_SCHEME_RE.test(first.text)) {
    return false;
  }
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
  // A program glued after an expansion may be the generator also with a Windows suffix.
  return afterLeading !== "" && isPackageName(withoutWindowsSuffix(afterLeading));
}

const BRACE_OPEN = "{";
const BRACE_CLOSE = "}";
const BRACE_SEPARATOR = ",";
/**
 * How many alternatives of a brace list are read glued to the rest of their word. Each such word
 * is as long as the whole word, so the work grows as their count times the word's length
 * (ADR-048); past the bound each alternative is read alone, and a word whose text holds a part
 * of the generator's name is uncertain: it gets a step, never a rename or silence.
 */
const MAX_GLUED_ALTERNATIVES = 64;

/** The words a brace list makes, and whether past the bound they may name the generator. */
export interface BraceWords {
  readonly words: WordPiece[][];
  readonly isUncertain: boolean;
}

/** An unquoted brace list in a literal part: the part, where it is, and its alternatives. */
interface BraceList {
  readonly part: number;
  readonly span: Span;
  readonly alternatives: readonly Span[];
}

/** The first brace list of a literal part (`{a,b}`, its top-level commas), or undefined. */
function partBraceList(text: string, part: WordPart, index: number): BraceList | undefined {
  let open = part.span.start;
  while (open < part.span.end && text[open] !== BRACE_OPEN) {
    open++;
  }
  if (open >= part.span.end) {
    return undefined;
  }
  const alternatives: Span[] = [];
  let depth = 0;
  let from = open + 1;
  for (let at = open + 1; at < part.span.end; at++) {
    const char = text[at];
    depth += char === BRACE_OPEN ? 1 : 0;
    if (depth === 0 && (char === BRACE_SEPARATOR || char === BRACE_CLOSE)) {
      alternatives.push({ start: from, end: at });
      from = at + 1;
    }
    if (depth === 0 && char === BRACE_CLOSE) {
      const span = { start: open, end: at + 1 };
      return alternatives.length > 1 ? { part: index, span, alternatives } : undefined;
    }
    depth -= char === BRACE_CLOSE ? 1 : 0;
  }
  return undefined;
}

/**
 * The words that bash makes of a word with an unquoted brace list (`{openapi-typescript,x}`):
 * one per alternative of its first list, glued to the text around the list. Bash expands the
 * list before it runs the command, so the first is the program and the others its arguments.
 */
export function braceAlternatives(text: string, parts: readonly WordPart[]): BraceWords {
  const lists = parts.map((part, index) =>
    part.kind === "literal" ? partBraceList(text, part, index) : undefined,
  );
  const list = lists.find((found): found is BraceList => found !== undefined);
  if (list === undefined) {
    return { words: [], isUncertain: false };
  }
  const piece = (start: number, end: number): WordPiece => ({
    kind: "text",
    text: text.slice(start, end),
  });
  if (list.alternatives.length > MAX_GLUED_ALTERNATIVES) {
    const words = list.alternatives.map(({ start, end }) => [piece(start, end)]);
    return {
      words,
      isUncertain: namesGeneratorPart(text.slice(parts[0]?.span.start, parts.at(-1)?.span.end)),
    };
  }
  const part = parts[list.part] as WordPart;
  const before = [
    ...wordPieces(text, parts.slice(0, list.part)),
    piece(part.span.start, list.span.start),
  ];
  const after = [
    piece(list.span.end, part.span.end),
    ...wordPieces(text, parts.slice(list.part + 1)),
  ];
  const words = list.alternatives.map(({ start, end }) => [...before, piece(start, end), ...after]);
  return { words, isUncertain: false };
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
