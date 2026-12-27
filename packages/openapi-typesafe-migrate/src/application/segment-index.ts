/**
 * The project files that name a path segment (`lib.sh`, `gen.sh`), found in one pass over the
 * project's texts: the callers of a sourced file's functions (sourced-function-callers.ts) and
 * the runs of a script (script-run-callers.ts) are looked for there.
 */

/** The files that name each path segment, found in one pass over the project's texts. */
export interface SegmentIndex {
  readonly namingFiles: (segment: string) => readonly string[];
}

/** The characters of a file name, which a name that only ends with a segment has before it. */
const NAME_CHARACTER_RE = /[A-Za-z0-9._-]/;
/** The whole names of a text: runs of the characters of a file name. */
const NAME_RUN_RE = /[A-Za-z0-9._-]+/g;
/** A segment of only those characters, which the index finds as one whole name. */
const WHOLE_NAME_RE = /^[A-Za-z0-9._-]+$/;

/** The last segment of a path: what any reference to the file must write. */
export const lastSegment = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/**
 * The project's files by the whole names they hold, so a segment's files cost one lookup, not
 * a pass over every text per sourced file. A file the plan could not read may name any segment.
 */
export function segmentIndex(
  files: readonly string[],
  texts: ReadonlyMap<string, string>,
): SegmentIndex {
  const unread = files.filter((file) => !texts.has(file));
  const byName = new Map<string, string[]>();
  for (const file of files) {
    for (const name of new Set(texts.get(file)?.match(NAME_RUN_RE) ?? [])) {
      const known = byName.get(name);
      if (known === undefined) {
        byName.set(name, [file]);
      } else {
        known.push(file);
      }
    }
  }
  const scan = (segment: string) =>
    files.filter((file) => namesSegment(texts.get(file) ?? "", segment));
  return {
    // One unread file is enough to leave the callers unknown (sourced-function-callers.ts).
    namingFiles: (segment) =>
      unread.length > 0
        ? unread
        : WHOLE_NAME_RE.test(segment)
          ? (byName.get(segment) ?? [])
          : scan(segment),
  };
}

/** Whether a text names a path segment whole: `lib.sh` names `b.sh` nowhere. */
function namesSegment(text: string, segment: string): boolean {
  for (let at = text.indexOf(segment); at >= 0; at = text.indexOf(segment, at + 1)) {
    const before = at === 0 ? "" : (text[at - 1] as string);
    const after = text[at + segment.length] ?? "";
    if (!NAME_CHARACTER_RE.test(before) && !NAME_CHARACTER_RE.test(after)) {
      return true;
    }
  }
  return false;
}
