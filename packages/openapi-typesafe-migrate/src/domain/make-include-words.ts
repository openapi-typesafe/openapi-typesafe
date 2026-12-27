import { type MakeWord, referenceEnd } from "./make-line-text.js";
import { expandedText, type ValueText } from "./make-value-texts.js";
import {
  type FolderEntriesAt,
  hasWildcard,
  matchWildcard,
  type WildcardMatch,
} from "./make-wildcards.js";
import { projectPathFrom } from "./relative-references.js";

/**
 * The files that an `include` line names, as make finds them: make expands the line's references
 * when it reads the line (make-value-texts.ts), splits the result into words, and expands the
 * wildcards of each word (make-wildcards.ts). A relative path is looked for in the folder make
 * runs in, the folder of the Makefile it was given. A word the tool cannot know (a reference
 * without a known text, a path outside the project) makes the whole line unknown. Make reads a
 * word that starts with `~` as a home folder (`~/.local.mk`, `~user/x.mk`), which is outside the
 * project. A wildcard is matched against the folders on disk; until they are listed
 * (`requestFolders`), the line is unknown.
 *
 * `$(wildcard …)` gives the files of its words that exist (`-include $(wildcard .env)`). It is
 * read as its words: a word where no file is reads nothing, as for any include
 * (make-includes.ts), and a pattern matches as an include's own pattern does.
 *
 * Make reads the files of one wildcard in the order of its locale. Where that order is not the
 * same in every locale, the files come in byte order with that group named (`unordered`), and
 * make-include-order.ts decides whether their order can change what make reads.
 */

/**
 * The project paths of an include line in make's order, and the groups of them whose order
 * depends on make's locale.
 */
export interface IncludedPaths {
  readonly paths: readonly string[];
  readonly unordered: readonly (readonly string[])[];
}

/** Where make reads an include line: its folder, the folders on disk, and the values there. */
export interface IncludePlace {
  readonly folder: string;
  readonly folderEntries: FolderEntriesAt;
  /** Asks for the entries of folders that a wildcard of the line needs. */
  readonly requestFolders: (folders: readonly string[]) => void;
  /** The values where make reads the line, computed only for a line that references one. */
  readonly valueTexts: () => ValueText;
}

const DOLLAR = "$";
const HOME_FOLDER = "~";
const WORD_SEPARATOR = " ";
/** What make splits an expanded line at: C's `isspace`. */
const SPACES_RE = /[ \t\n\r\v\f]+/;
/** The start of a `wildcard` call and the blanks after its name. */
const WILDCARD_CALL_RE = /\$[({]wildcard[ \t]+/g;

/**
 * The text with each `$(wildcard …)` call replaced by its words, a call inside one too. A call
 * inside a call is read with the outer one, so the search goes on after the outer call.
 */
function withWildcardWords(text: string): string {
  const parts: string[] = [];
  let index = 0;
  for (const call of text.matchAll(WILDCARD_CALL_RE)) {
    if (call.index < index) {
      continue;
    }
    // Searching one past the text tells a call closed by the last character from an unclosed
    // one, which runs past the text.
    const end = referenceEnd(text, call.index, text.length + 1);
    if (end > text.length) {
      // An unclosed call stays as written: an unknown reference, so the line is unknown.
      break;
    }
    const words = withWildcardWords(text.slice(call.index + call[0].length, end - 1));
    parts.push(text.slice(index, call.index), words);
    index = end;
  }
  parts.push(text.slice(index));
  return parts.join("");
}

/** The project paths an include line names (`IncludedPaths`), or undefined when one is unknown. */
export function includedProjectPaths(
  words: readonly MakeWord[],
  place: IncludePlace,
): IncludedPaths | undefined {
  const written = withWildcardWords(words.map(({ text }) => text).join(WORD_SEPARATOR));
  const expanded = written.includes(DOLLAR) ? expandedText(written, place.valueTexts()) : written;
  const paths = (expanded ?? "")
    .split(SPACES_RE)
    .filter((word) => word !== "")
    .map((word) =>
      word.startsWith(HOME_FOLDER) ? undefined : projectPathFrom(place.folder, word),
    );
  if (expanded === undefined || paths.some((path) => path === undefined)) {
    return undefined;
  }
  const matches = (paths as string[]).map(
    (path): WildcardMatch =>
      hasWildcard(path)
        ? matchWildcard(path, place.folderEntries)
        : { kind: "paths", paths: [path] },
  );
  const pending = matches.flatMap((match) => (match.kind === "pending" ? match.folders : []));
  place.requestFolders(pending);
  const known = matches.flatMap((match) =>
    match.kind === "paths" || match.kind === "unordered" ? [match] : [],
  );
  if (known.length < matches.length) {
    return undefined;
  }
  const unordered = known.flatMap((match) => (match.kind === "unordered" ? [match.paths] : []));
  return { paths: known.flatMap((match) => match.paths), unordered };
}
