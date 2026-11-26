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
 * The order matters, as a later file's value replaces an earlier one's. So when two matches may
 * sort apart in another locale (their first differing characters are not both lower-case
 * letters, both upper-case letters or both digits) the word is unknown.
 *
 * Glob reads the folders on disk, so a file the project does not list (an ignored `local.mk`)
 * matches too. The tool matches name by name against the entries of each folder
 * (`FolderEntries`), from the folder before the first wildcard. The last name matches any entry,
 * as glob does: a pipe, a link or a folder is a path make then opens, and reading it is the
 * caller's to decide. A link or other special entry that a name before the last matches may
 * lead to any folder, so the word is then unknown.
 */

import { matchesWhole, type WildcardStep } from "./wildcard-steps.js";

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
 * The files a wildcard word matches, sorted, or the word itself when none does; the folders whose
 * entries are needed first; or "unknown" when a special entry matches.
 */
export type WildcardMatch =
  | { readonly kind: "paths"; readonly paths: readonly string[] }
  | { readonly kind: "pending"; readonly folders: readonly string[] }
  | { readonly kind: "unknown" };

const UNKNOWN_MATCH: WildcardMatch = { kind: "unknown" };

const SEPARATOR = "/";
const ESCAPE = "\\";
const ANY_NAME = "*";
const ANY_CHARACTER = "?";
const CLASS_START = "[";
const CLASS_END = "]";
const CLASS_NEGATIONS: ReadonlySet<string> = new Set(["!", "^"]);
const RANGE = "-";
/** An unescaped wildcard character. */
const WILDCARD_RE = /(?:^|[^\\])(?:\\\\)*[*?[]/;
/** The character that starts a hidden name, which no wildcard at the start of a name matches. */
const HIDDEN_START = ".";

/** Whether a word holds a wildcard that make expands. */
export const hasWildcard = (word: string): boolean => WILDCARD_RE.test(word);

/** What one item of a bracket class takes: one character, or a range of them. */
type ClassItem = { readonly low: number; readonly high: number };

const codeOf = (char: string): number => char.codePointAt(0) ?? 0;

/** The items of a class from its characters: `a-z` is a range, a `-` at either end is itself. */
function classItems(members: readonly string[]): ClassItem[] {
  const items: ClassItem[] = [];
  for (let index = 0; index < members.length; index++) {
    const low = codeOf(members[index] as string);
    const isRange = members[index + 1] === RANGE && index + 2 < members.length;
    const high = isRange ? codeOf(members[index + 2] as string) : low;
    items.push({ low, high });
    index += isRange ? 2 : 0;
  }
  return items;
}

/** A bracket class from `[` at `start`, as a step and the index after it, or undefined. */
function bracketClass(
  pattern: readonly string[],
  start: number,
): { step: WildcardStep; next: number } | undefined {
  let index = start + 1;
  const isNegated = CLASS_NEGATIONS.has(pattern[index] ?? "");
  index += isNegated ? 1 : 0;
  // A `]` right after the `[` (or its negation) is a member, not the end.
  const members: string[] = pattern[index] === CLASS_END ? [CLASS_END] : [];
  index += members.length;
  for (; index < pattern.length && pattern[index] !== CLASS_END; index++) {
    if (pattern[index] === SEPARATOR) {
      return undefined;
    }
    members.push(pattern[index] as string);
  }
  if (index >= pattern.length) {
    return undefined;
  }
  const items = classItems(members);
  const isMember = (char: string): boolean =>
    items.some(({ low, high }) => codeOf(char) >= low && codeOf(char) <= high);
  // A negated class matches no `/` in glob, which never comes up: names are matched one by one.
  const accepts = (char: string): boolean => isMember(char) !== isNegated;
  return { step: { kind: "one", accepts }, next: index + 1 };
}

const isNotSeparator = (char: string): boolean => char !== SEPARATOR;
const NOT_HIDDEN: WildcardStep = { kind: "next-is-not", char: HIDDEN_START };

/** The steps of one character of a wildcard word at `index`, and the index after it. */
function piece(pattern: readonly string[], index: number): { steps: WildcardStep[]; next: number } {
  const char = pattern[index] as string;
  const isNameStart = index === 0 || pattern[index - 1] === SEPARATOR;
  const hidden = isNameStart ? [NOT_HIDDEN] : [];
  const plain = (written: string): WildcardStep => ({
    kind: "one",
    accepts: (other) => other === written,
  });
  if (char === ESCAPE && index + 1 < pattern.length) {
    return { steps: [plain(pattern[index + 1] as string)], next: index + 2 };
  }
  if (char === ANY_NAME || char === ANY_CHARACTER) {
    const kind = char === ANY_NAME ? "run" : "one";
    return { steps: [...hidden, { kind, accepts: isNotSeparator }], next: index + 1 };
  }
  const found = char === CLASS_START ? bracketClass(pattern, index) : undefined;
  return found === undefined
    ? { steps: [plain(char)], next: index + 1 }
    : { steps: [...hidden, found.step], next: found.next };
}

/** The steps of a wildcard word, given one character per item, which match whole paths. */
function wildcardSteps(pattern: readonly string[]): WildcardStep[] {
  const steps: WildcardStep[] = [];
  for (let index = 0; index < pattern.length; ) {
    const found = piece(pattern, index);
    steps.push(...found.steps);
    index = found.next;
  }
  return steps;
}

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
  return (entry) => {
    const isMatch = matchesWhole(byByte, bytesOf(entry));
    return isMatch === matchesWhole(byCharacter, charactersOf(entry)) ? isMatch : undefined;
  };
}

/** Characters that sort the same way in every locale make may run in, against one another. */
const SAME_ORDER_CLASSES: readonly RegExp[] = [/[a-z]/, /[A-Z]/, /[0-9]/];

/**
 * Whether two names sorted by byte keep their order in any locale: one is the start of the
 * other, or their first differing characters are of one class of `SAME_ORDER_CLASSES`.
 */
function isSameOrder(left: string, right: string): boolean {
  let index = 0;
  while (index < left.length && left[index] === right[index]) {
    index++;
  }
  const pair = [left[index] ?? "", right[index] ?? ""];
  return pair.includes("") || SAME_ORDER_CLASSES.some((chars) => pair.every((c) => chars.test(c)));
}

/** Whether each name of a byte-sorted list keeps its place in any locale. */
const isOrderFixed = (sorted: readonly string[]): boolean =>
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
      pending.push(...(entries === undefined ? [folder] : []));
      next.push(...(matched ?? []).map((entry) => inFolder(folder, entry)));
    }
    found = index < first ? found : next;
  }
  if (pending.length > 0) {
    return { kind: "pending", folders: pending };
  }
  // Code unit order: it is byte order wherever the order is fixed, as both differ in ASCII there.
  const sorted = found.sort();
  if (!isOrderFixed(sorted)) {
    return UNKNOWN_MATCH;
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
