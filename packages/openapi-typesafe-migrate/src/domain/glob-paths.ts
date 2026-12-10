/**
 * Whether a project path matches a shell glob as the shell expands it (round 24): `*` and `?`
 * match within one folder name, `[abc]` (`[!abc]`, `[a-z]`) one character of a set, and a `**`
 * folder (from `find`, find-run-files.ts) any number of folders. Matched without a regular
 * expression, by the usual walk that goes back to the last `*`, so a path costs its length times
 * the glob's at most.
 */

const SEPARATOR = "/";
const ANY_FOLDERS = "**";
const ANY = "*";
const ONE = "?";
const SET_START = "[";
const SET_END = "]";
const NEGATIONS: ReadonlySet<string> = new Set(["!", "^"]);
const RANGE = "-";

/** The end of the set that starts at `start` (after its `]`), or -1 when it does not close. */
function setEnd(glob: string, start: number): number {
  const first = start + 1 + (NEGATIONS.has(glob[start + 1] ?? "") ? 1 : 0);
  const close = glob.indexOf(SET_END, first + 1);
  return close === -1 ? -1 : close + 1;
}

/** Whether a character is in the set written between `start` and `end` (its brackets too). */
function inSet(glob: string, start: number, end: number, char: string): boolean {
  const isNegated = NEGATIONS.has(glob[start + 1] ?? "");
  let found = false;
  for (let at = start + (isNegated ? 2 : 1); at < end - 1; at += 1) {
    const low = glob[at] as string;
    const isRange = glob[at + 1] === RANGE && at + 2 < end - 1;
    const high = isRange ? (glob[at + 2] as string) : low;
    found ||= char >= low && char <= high;
    at += isRange ? 2 : 0;
  }
  return found !== isNegated;
}

/** How many glob characters the token at `at` takes when it matches `char`; 0 when it fails. */
function tokenWidth(glob: string, at: number, char: string): number {
  const token = glob[at];
  if (token === ONE) {
    return 1;
  }
  const end = token === SET_START ? setEnd(glob, at) : -1;
  if (end !== -1) {
    return inSet(glob, at, end, char) ? end - at : 0;
  }
  return token === char ? 1 : 0;
}

/** Whether one folder name matches one glob segment. */
function segmentMatches(glob: string, name: string): boolean {
  let at = 0;
  let index = 0;
  let star = -1;
  let starIndex = 0;
  while (index < name.length) {
    const width =
      at < glob.length && glob[at] !== ANY ? tokenWidth(glob, at, name[index] ?? "") : 0;
    if (width > 0) {
      at += width;
      index += 1;
    } else if (glob[at] === ANY) {
      star = at;
      starIndex = index;
      at += 1;
    } else if (star === -1) {
      return false;
    } else {
      at = star + 1;
      starIndex += 1;
      index = starIndex;
    }
  }
  while (glob[at] === ANY) {
    at += 1;
  }
  return at === glob.length;
}

/** The positions in `names` after one glob segment, from those it may start at. */
function afterSegment(segment: string, starts: ReadonlySet<number>, names: readonly string[]) {
  const next = new Set<number>();
  if (segment === ANY_FOLDERS) {
    const first = Math.min(...starts);
    for (let at = first; at <= names.length; at += 1) {
      next.add(at);
    }
    return next;
  }
  for (const start of starts) {
    if (start < names.length && segmentMatches(segment, names[start] as string)) {
      next.add(start + 1);
    }
  }
  return next;
}

/** Whether a path matches a glob (above). */
export function globMatches(glob: string, path: string): boolean {
  const names = path.split(SEPARATOR);
  // The positions in `names` the next glob segment may start at.
  let starts: ReadonlySet<number> = new Set([0]);
  for (const segment of glob.split(SEPARATOR)) {
    starts = starts.size === 0 ? starts : afterSegment(segment, starts, names);
  }
  return starts.has(names.length);
}

const WILDCARD_RE = /[*?[]/;

/** The paths whose text starts with `prefix`, from paths sorted as strings. */
function withPrefix(sorted: readonly string[], prefix: string): readonly string[] {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((sorted[middle] as string) < prefix) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  let end = low;
  while (end < sorted.length && (sorted[end] as string).startsWith(prefix)) {
    end += 1;
  }
  return sorted.slice(low, end);
}

/**
 * The paths that match a glob, among `paths`, each glob matched once. Only the paths that can
 * match are tried: those with the glob's last name when it has no wildcard, else those that
 * start with the text before its first wildcard; so many globs over many files stay near linear.
 */
export function globMatcher(paths: Iterable<string>): (glob: string) => readonly string[] {
  const sorted = [...paths].sort();
  const byName = new Map<string, string[]>();
  for (const path of sorted) {
    const name = path.slice(path.lastIndexOf(SEPARATOR) + 1);
    const named = byName.get(name) ?? [];
    named.push(path);
    byName.set(name, named);
  }
  const known = new Map<string, readonly string[]>();
  return (glob) => {
    const found = known.get(glob);
    if (found !== undefined) {
      return found;
    }
    const lastName = glob.slice(glob.lastIndexOf(SEPARATOR) + 1);
    const wildcard = glob.search(WILDCARD_RE);
    const candidates = WILDCARD_RE.test(lastName)
      ? withPrefix(sorted, glob.slice(0, wildcard < 0 ? glob.length : wildcard))
      : (byName.get(lastName) ?? []);
    const matched = candidates.filter((path) => globMatches(glob, path));
    known.set(glob, matched);
    return matched;
  };
}
