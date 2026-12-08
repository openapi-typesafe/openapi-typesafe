import { projectPathFrom } from "../relative-references.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import {
  changesFolder,
  type SourceFolders,
  scriptFolderTargets,
  sourcedCandidates,
  sourcedPathWord,
} from "./source-paths.js";

/**
 * The folders the current folder of a text's shell may be at each of its commands: those it
 * starts in, then the target of each `cd` that runs on every path of the text's own scope
 * (`cd sub`, `cd "$(dirname "$0")"`), with `pushd sub` read as such a `cd` that keeps the
 * folders before it, and `popd` going back to them. Any other folder change (a `cd` in a
 * branch, a loop or a function, one to a computed folder, `pushd` with no folder or with a
 * stack index) leaves the folder unknown from there on, and so does a shell whose earlier texts
 * change it. A relative source path or PATH entry is read from
 * these folders (shell-effects.ts, search-path.ts).
 */

/** The folders at an offset, or undefined where the tool does not know them. */
export type FoldersAt = (offset: number) => readonly string[] | undefined;

const CD = "cd";
const PUSHD = "pushd";
const POPD = "popd";
/** A target with an expansion, a glob, a brace, a tilde or an escape is not plain text. */
const NOT_PLAIN_RE = /[$`*?[\]{}~\\]/;
const QUOTE_RE = /"/g;
const SEPARATOR = "/";
const TRAILING_SEPARATOR_RE = /\/$/;
/**
 * The longest folder path a `cd` gives that the tool reads: a chain of many `cd d` would build
 * paths that grow with the chain, so the work would grow with its square. No project nests its
 * folders this deep; a longer path is a folder the tool does not know.
 */
const MAX_FOLDER_LENGTH = 1024;

/** A change of the folder: where, and the folders after it, or undefined for unknown ones. */
interface FolderChange {
  readonly at: number;
  readonly folders: readonly string[] | undefined;
}

/** The folders a plain relative target names from each folder, or undefined. */
function plainTargets(target: string, folders: readonly string[]): string[] | undefined {
  if (NOT_PLAIN_RE.test(target) || target.startsWith(SEPARATOR)) {
    return undefined;
  }
  const paths = folders.map((folder) => projectPathFrom(folder, `${target}${SEPARATOR}`));
  if (paths.some((path) => path === undefined || path.length > MAX_FOLDER_LENGTH)) {
    return undefined;
  }
  return [...new Set(paths.map((path) => (path ?? "").replace(TRAILING_SEPARATOR_RE, "")))];
}

/**
 * The folders after one `cd`, from those before it; undefined for a change the tool cannot
 * read. A script-folder target (`$(dirname "$0")`) is read only before any move: `$0` may be a
 * path from the folder the shell started in.
 */
function cdTargets(invocation: Invocation, before: FolderChange | undefined, from: SourceFolders) {
  const { words, scope, isOnEveryPath } = invocation;
  const [program, target, ...rest] = words;
  const isMove = program?.value === CD || program?.value === PUSHD;
  const isRead = isMove && target !== undefined && rest.length === 0;
  const folders = before === undefined ? from.folders : before.folders;
  if (!isRead || scope.kind !== "script" || !isOnEveryPath || folders === undefined) {
    return undefined;
  }
  const raw = target.raw.replace(QUOTE_RE, "");
  const fromScript = before === undefined ? scriptFolderTargets(raw, from) : undefined;
  return fromScript ?? plainTargets(raw, folders);
}

/** The changes of the folder in a text, in order. */
function folderChanges(invocations: readonly Invocation[], from: SourceFolders): FolderChange[] {
  const changes: FolderChange[] = [];
  const pushed: (FolderChange | undefined)[] = [];
  const moves = invocations.filter(changesFolder);
  const ordered = moves.sort(
    (left, right) => (left.words[0]?.start ?? 0) - (right.words[0]?.start ?? 0),
  );
  for (const invocation of ordered) {
    const before = changes.at(-1);
    const at = invocation.words[0]?.start ?? 0;
    if (isPlainPopd(invocation) && pushed.length > 0) {
      const back = pushed.pop();
      changes.push({ at, folders: back === undefined ? from.folders : back.folders });
      continue;
    }
    const folders = cdTargets(invocation, before, from);
    if (invocation.words[0]?.value === PUSHD && folders !== undefined) {
      pushed.push(before);
    }
    changes.push({ at, folders });
  }
  return changes;
}

/** Whether a command is a `popd` with no arguments that runs on every path of the text. */
const isPlainPopd = ({ words, scope, isOnEveryPath }: Invocation): boolean =>
  words.length === 1 && words[0]?.value === POPD && scope.kind === "script" && isOnEveryPath;

/** The index of the last change before `offset`, or -1. */
function lastChangeBefore(changes: readonly FolderChange[], offset: number): number {
  let low = 0;
  let high = changes.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((changes[middle]?.at ?? 0) < offset) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low - 1;
}

/** A source of a text: the files its path may name, and the folders the sourced file runs in. */
export interface TextSource {
  readonly candidates: readonly string[];
  readonly from: SourceFolders;
}

/**
 * The sources of a text that starts in `from`, each read from the folders at it; a source
 * where the folder is unknown names no file the tool knows. A sourced file keeps `$0`.
 */
export function textSources(invocations: readonly Invocation[], from: SourceFolders): TextSource[] {
  const foldersAt = folderTimeline(invocations, from, false);
  return invocations.flatMap(({ words }) => {
    const word = sourcedPathWord(words);
    const folders = word === undefined ? undefined : foldersAt(word.start);
    if (word === undefined || folders === undefined) {
      return [];
    }
    const isMoved = from.isMoved === true || folders !== from.folders;
    const { zeroFolders } = from;
    const at = zeroFolders === undefined ? { folders, isMoved } : { folders, zeroFolders, isMoved };
    const candidates = sourcedCandidates(word, { ...at, ...ownFolderOf(from) }) ?? [];
    return [{ candidates, from: at }];
  });
}

const ownFolderOf = ({ ownFolder }: SourceFolders) =>
  ownFolder === undefined ? {} : { ownFolder };

/** The folders at each command of a text that starts in `from`, moved before it or not. */
export function folderTimeline(
  invocations: readonly Invocation[],
  from: SourceFolders,
  isMovedBefore: boolean,
): FoldersAt {
  if (isMovedBefore) {
    return () => undefined;
  }
  const changes = folderChanges(invocations, from);
  return (offset) => {
    const index = lastChangeBefore(changes, offset);
    return index < 0 ? from.folders : changes[index]?.folders;
  };
}
