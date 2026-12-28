import { appendAll } from "./list-append.js";
/**
 * The wildcards of a Makefile's `include` (`include mk/*.mk`). Make expands a word with `*`, `?`
 * or `[…]` with `glob` (glob.c, without `GLOB_PERIOD`): each wildcard matches within one folder
 * name, never a `/`, and not the `.` that starts a hidden name; a `\` makes the next character
 * plain. A word that matches no file stays the word itself, a file make then cannot find.
 *
 * What `?` and `[…]` match in a name that is not ASCII depends on the build of make: the glob
 * make ships (macOS) matches one byte, so `?.mk` misses `é.mk` (two bytes in UTF-8), and the
 * glob of glibc (Linux) matches one character in a UTF-8 locale, so `?.mk` finds it. The tool
 * matches each name both ways, and when they differ the word is unknown.
 *
 * The paths come sorted by `strcoll` in the locale make runs in, which the tool cannot know: the
 * C locale sorts `B.mk` before `a.mk` and `a.mk` before `a1.mk`, an English one the other way.
 * The order may matter, as a later file's value replaces an earlier one's. So when two matches
 * may sort apart in another locale (their first differing characters are not both digits) the
 * match is "unordered", and make-include-order.ts decides whether the order changes anything.
 * A class form that glob implementations read differently makes the word unknown
 * (make-wildcard-pattern.ts).
 *
 * Glob reads the folders on disk, so a file the project does not list (an ignored `local.mk`)
 * matches too. The tool matches name by name against the entries of each folder
 * (`FolderEntries`), from the folder before the first wildcard. The last name matches any entry,
 * as glob does: a pipe, a link or a folder is a path make then opens, and reading it is the
 * caller's to decide. A link or other special entry that a name before the last matches may
 * lead to any folder, so the word is then unknown.
 */

import { wildcardSteps } from "./make-wildcard-pattern.js";
import { matchesWhole } from "./wildcard-steps.js";

/** The entries of one folder on disk, by kind: links, pipes, sockets and devices are `others`. */
export interface FolderEntries {
  readonly files: readonly string[];
  readonly folders: readonly string[];
  readonly others: readonly string[];
}

/**
 * A folder that cannot be listed: it resolves outside the project, or the file system refuses
 * it. Make may still read files there, so a wildcard that needs it is unknown.
 */
export const UNREADABLE_FOLDER = "unreadable";

/** What listing a folder gives: its entries, or `UNREADABLE_FOLDER`. */
export type FolderListing = FolderEntries | typeof UNREADABLE_FOLDER;

/**
 * The listing of a project folder (`""` is the project folder), or undefined when it is not
 * listed yet.
 */
export type FolderEntriesAt = (folder: string) => FolderListing | undefined;

/**
 * The files a wildcard word matches, sorted, or the word itself when none does; the files it
 * matches in an order that depends on make's locale ("unordered", in byte order); the folders
 * whose entries are needed first; or "unknown" when a special entry matches.
 */
export type WildcardMatch =
  | { readonly kind: "paths"; readonly paths: readonly string[] }
  | { readonly kind: "unordered"; readonly paths: readonly string[] }
  | { readonly kind: "pending"; readonly folders: readonly string[] }
  | { readonly kind: "unknown" };

const UNKNOWN_MATCH: WildcardMatch = { kind: "unknown" };

const SEPARATOR = "/";
/** An unescaped wildcard character. */
const WILDCARD_RE = /(?:^|[^\\])(?:\\\\)*[*?[]/;

/** Whether a word holds a wildcard that make expands. */
export const hasWildcard = (word: string): boolean => WILDCARD_RE.test(word);

const inFolder = (folder: string, name: string): string =>
  folder === "" ? name : `${folder}${SEPARATOR}${name}`;

const UTF_8 = new TextEncoder();

/** A text as its UTF-8 bytes, one item per byte, so a pattern matches bytes as glob does. */
const bytesOf = (text: string): string[] =>
  Array.from(UTF_8.encode(text), (byte) => String.fromCharCode(byte));
/** A text as its characters, one item per code point, as glibc reads it in UTF-8. */
const charactersOf = (text: string): string[] => Array.from(text);

/** Whether a name matches by byte and by character alike, or undefined when the two differ. */
type NameMatch = (entry: string) => boolean | undefined;

/** The match of one name: by UTF-8 byte as make's own glob, by character as glibc's in UTF-8. */
function nameMatch(name: string): NameMatch {
  const byByte = wildcardSteps(bytesOf(name));
  const byCharacter = wildcardSteps(charactersOf(name));
  if (byByte === undefined || byCharacter === undefined) {
    return () => undefined;
  }
  return (entry) => {
    const isMatch = matchesWhole(byByte, bytesOf(entry));
    return isMatch === matchesWhole(byCharacter, charactersOf(entry)) ? isMatch : undefined;
  };
}

/**
 * The characters that sort the same way, against one another, in every locale make may run in:
 * the digits only. Letters do not: Lithuanian sorts `y` between `i` and `j`, Estonian sorts `z`
 * after `s`, Czech sorts `ch` after `h`, and most locales put `B` after `a`.
 */
const SAME_ORDER_DIGITS = /[0-9]/;

/**
 * Whether two names sorted by byte keep their order in any locale: one is the start of the
 * other, or their first differing characters are digits. It holds through a sorted list: when
 * it holds for each name and the next, it holds for any two (the first difference of two names
 * is the first difference of a neighbouring pair between them).
 */
export function isSameOrder(left: string, right: string): boolean {
  let index = 0;
  while (index < left.length && left[index] === right[index]) {
    index++;
  }
  const pair = [left[index] ?? "", right[index] ?? ""];
  return pair.includes("") || pair.every((character) => SAME_ORDER_DIGITS.test(character));
}

/** Whether each name of a byte-sorted list keeps its place in any locale. */
export const isOrderFixed = (sorted: readonly string[]): boolean =>
  sorted.every((path, index) => index === 0 || isSameOrder(sorted[index - 1] as string, path));

/**
 * The entries of a folder that one name of a word matches: any entry for the last name, folders
 * before it; undefined when a special entry matches a name before the last, or when an entry
 * matches by byte and not by character or the other way.
 */
function matchingEntries(name: string, entries: FolderEntries, isLast: boolean) {
  const match = nameMatch(name);
  const { files, folders, others } = entries;
  const relevant = isLast ? [...files, ...folders, ...others] : [...folders, ...others];
  if (relevant.some((entry) => match(entry) === undefined)) {
    return undefined;
  }
  const matches = (entry: string): boolean => match(entry) === true;
  if (isLast) {
    return relevant.filter(matches);
  }
  return others.some(matches) ? undefined : folders.filter(matches);
}

/** The files on disk that a wildcard project path matches, name by name (see `WildcardMatch`). */
export function matchWildcard(pattern: string, entriesAt: FolderEntriesAt): WildcardMatch {
  const names = pattern.split(SEPARATOR);
  const first = Math.max(names.findIndex(hasWildcard), 0);
  let found = [names.slice(0, first).join(SEPARATOR)];
  const pending: string[] = [];
  for (const [index, name] of names.entries()) {
    const next: string[] = [];
    for (const folder of index < first ? [] : found) {
      const entries = entriesAt(folder);
      if (entries === UNREADABLE_FOLDER) {
        return UNKNOWN_MATCH;
      }
      const matched = entries && matchingEntries(name, entries, index === names.length - 1);
      if (entries !== undefined && matched === undefined) {
        return UNKNOWN_MATCH;
      }
      appendAll(pending, entries === undefined ? [folder] : []);
      appendAll(
        next,
        (matched ?? []).map((entry) => inFolder(folder, entry)),
      );
    }
    found = index < first ? found : next;
  }
  if (pending.length > 0) {
    return { kind: "pending", folders: pending };
  }
  // Code unit order is byte order wherever the order is fixed: the names differ first in a
  // digit there. Elsewhere it is one order of the names that make may read.
  const sorted = found.sort();
  if (!isOrderFixed(sorted)) {
    return { kind: "unordered", paths: sorted };
  }
  return { kind: "paths", paths: sorted.length === 0 ? [pattern] : sorted };
}

/** The entries of each folder of a list of project paths, as a folder on disk holds them. */
export function folderEntriesOf(
  files: readonly string[],
  others: readonly string[] = [],
): FolderEntriesAt {
  return (folder) => {
    const prefix = folder === "" ? "" : `${folder}${SEPARATOR}`;
    const below = (paths: readonly string[]): string[] =>
      paths.filter((path) => path.startsWith(prefix)).map((path) => path.slice(prefix.length));
    const direct = (paths: readonly string[]): string[] =>
      below(paths).filter((rest) => !rest.includes(SEPARATOR));
    const nested = below([...files, ...others]).filter((rest) => rest.includes(SEPARATOR));
    const folders = new Set(nested.map((rest) => rest.slice(0, rest.indexOf(SEPARATOR))));
    return { files: direct(files), folders: [...folders], others: direct(others) };
  };
}
