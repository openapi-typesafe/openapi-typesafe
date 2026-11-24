/**
 * The wildcards of a Makefile's `include` (`include mk/*.mk`). Make expands a word with `*`, `?`
 * or `[…]` with `glob` (glob.c, without `GLOB_PERIOD`): each wildcard matches within one folder
 * name, never a `/`, and not the `.` that starts a hidden name; a `\` makes the next character
 * plain. The paths come sorted, and a word that matches no file stays the word itself, a file
 * make then cannot find. The tool sorts by character, the order of the C locale (make 3.81 and
 * 4.3 or newer sort by the locale make runs in, which may differ for the case of letters).
 *
 * Glob reads the folders on disk, so a file the project does not list (an ignored `local.mk`)
 * matches too. The tool matches name by name against the entries of each folder
 * (`FolderEntries`), from the folder before the first wildcard. The last name matches any entry,
 * as glob does: a pipe, a link or a folder is a path make then opens, and reading it is the
 * caller's to decide. A link or other special entry that a name before the last matches may
 * lead to any folder, so the word is then unknown.
 */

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
const REGEXP_SPECIAL_RE = /[.*+?^${}()|[\]\\/]/g;
const NO_HIDDEN_NAME = "(?!\\.)";
const NOT_SEPARATOR_RUN = "[^/]*";
const NOT_SEPARATOR = "[^/]";

/** Whether a word holds a wildcard that make expands. */
export const hasWildcard = (word: string): boolean => WILDCARD_RE.test(word);

const literal = (char: string): string => char.replace(REGEXP_SPECIAL_RE, "\\$&");

/** A bracket class from `[` at `start`, as a pattern and the index after it, or undefined. */
function bracketClass(
  pattern: string,
  start: number,
): { source: string; next: number } | undefined {
  let index = start + 1;
  const isNegated = CLASS_NEGATIONS.has(pattern[index] ?? "");
  index += isNegated ? 1 : 0;
  // A `]` right after the `[` (or its negation) is a member, not the end.
  const members: string[] = [pattern[index] === CLASS_END ? `\\${CLASS_END}` : ""];
  index += pattern[index] === CLASS_END ? 1 : 0;
  for (; index < pattern.length && pattern[index] !== CLASS_END; index++) {
    const char = pattern[index] as string;
    if (char === SEPARATOR) {
      return undefined;
    }
    members.push(char === RANGE ? RANGE : literal(char));
  }
  if (index >= pattern.length) {
    return undefined;
  }
  const source = `[${isNegated ? "^/" : ""}${members.join("")}]`;
  return { source, next: index + 1 };
}

/** The pattern of one character of a wildcard word at `index`, and the index after it. */
function piece(pattern: string, index: number): { source: string; next: number } {
  const char = pattern[index] as string;
  const isNameStart = index === 0 || pattern[index - 1] === SEPARATOR;
  const hidden = isNameStart ? NO_HIDDEN_NAME : "";
  if (char === ESCAPE && index + 1 < pattern.length) {
    return { source: literal(pattern[index + 1] as string), next: index + 2 };
  }
  if (char === ANY_NAME) {
    return { source: `${hidden}${NOT_SEPARATOR_RUN}`, next: index + 1 };
  }
  if (char === ANY_CHARACTER) {
    return { source: `${hidden}${NOT_SEPARATOR}`, next: index + 1 };
  }
  const found = char === CLASS_START ? bracketClass(pattern, index) : undefined;
  return found === undefined
    ? { source: literal(char), next: index + 1 }
    : { source: `${hidden}${found.source}`, next: found.next };
}

/** The regular expression of a wildcard word, which matches whole project paths. */
function wildcardPattern(pattern: string): RegExp {
  const parts: string[] = [];
  for (let index = 0; index < pattern.length; ) {
    const { source, next } = piece(pattern, index);
    parts.push(source);
    index = next;
  }
  return new RegExp(`^${parts.join("")}$`);
}

const inFolder = (folder: string, name: string): string =>
  folder === "" ? name : `${folder}${SEPARATOR}${name}`;

/**
 * The entries of a folder that one name of a word matches: any entry for the last name, folders
 * before it; undefined when a special entry matches a name before the last.
 */
function matchingEntries(name: string, entries: FolderEntries, isLast: boolean) {
  const matches = wildcardPattern(name);
  const { files, folders, others } = entries;
  if (isLast) {
    return [...files, ...folders, ...others].filter((entry) => matches.test(entry));
  }
  return others.some((entry) => matches.test(entry))
    ? undefined
    : folders.filter((entry) => matches.test(entry));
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
  return { kind: "paths", paths: found.length === 0 ? [pattern] : found.sort() };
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
