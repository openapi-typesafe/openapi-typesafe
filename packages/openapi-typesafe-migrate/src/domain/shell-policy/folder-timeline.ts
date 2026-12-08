import { projectPathFrom } from "../relative-references.js";
import type { CommandScope } from "../shell-invocations/command-scopes.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import type { ShellWord } from "../shell-word-parts.js";
import { type FolderStack, type StackFolders, stackAfter } from "./folder-stack.js";
import {
  changesFolder,
  movesFolder,
  ownShellOf,
  type SourceFolders,
  scriptFolderTargets,
  sourcedCandidates,
  sourcedPathWord,
} from "./source-paths.js";

/**
 * The folders the current folder of a text's shell may be at each of its commands: those it
 * starts in, then the target of each `cd` that runs on every path of the text's own scope
 * (`cd sub`, `cd "$(dirname "$0")"`), and of each `pushd` and `popd`, which change the
 * directory stack as bash does (folder-stack.ts: `pushd +1` turns it, `popd -n` keeps the
 * folder). Any other folder change (a `cd` in a branch, a loop or a function, one to a computed
 * folder) leaves the folder unknown from there on, and so does a shell whose earlier texts
 * change it. A folder change in a shell of its own (`(cd web && npm run x)`) leaves the folder
 * unknown in that shell, from the change to its last command; the script's shell keeps its own.
 * A relative source path or PATH entry is read from these folders (shell-effects.ts,
 * search-path.ts).
 */

/** The folders at an offset, or undefined where the tool does not know them. */
export type FoldersAt = (offset: number) => readonly string[] | undefined;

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
 * The folders a target of `cd` or `pushd` names from the current folders; undefined for one the
 * tool cannot read. A script-folder target (`$(dirname "$0")`) is read only before any move:
 * `$0` may be a path from the folder the shell started in.
 */
function targetFolders(word: ShellWord, current: StackFolders, from: FromFolders) {
  const raw = word.raw.replace(QUOTE_RE, "");
  const fromScript = from.isMoved ? undefined : scriptFolderTargets(raw, from.folders);
  return fromScript ?? (current === undefined ? undefined : plainTargets(raw, current));
}

/** Where a text starts, and whether a command before has moved it. */
interface FromFolders {
  readonly folders: SourceFolders;
  readonly isMoved: boolean;
}

/**
 * The directory stack after a command that changes the folder (folder-stack.ts); undefined,
 * the whole stack unknown, for one that does not run on every path of the text's own scope.
 */
function movedStack(invocation: Invocation, stack: FolderStack | undefined, from: FromFolders) {
  const { words, scope, isOnEveryPath } = invocation;
  if (stack === undefined || scope.kind !== "script" || !isOnEveryPath) {
    return undefined;
  }
  return stackAfter(words, stack, (word, current) => targetFolders(word, current, from));
}

/** The changes of the folder in a text, in order. */
function folderChanges(invocations: readonly Invocation[], from: SourceFolders): FolderChange[] {
  const changes: FolderChange[] = [];
  const moves = invocations.filter(changesFolder);
  const ordered = moves.sort(
    (left, right) => (left.words[0]?.start ?? 0) - (right.words[0]?.start ?? 0),
  );
  let stack: FolderStack | undefined = [from.folders];
  for (const invocation of ordered) {
    const at = invocation.words[0]?.start ?? 0;
    stack = movedStack(invocation, stack, { folders: from, isMoved: changes.length > 0 });
    changes.push({ at, folders: stack?.[0] });
  }
  return changes;
}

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

/** A part of a text where the folder is unknown: from a folder change in a shell of its own. */
interface UnknownPart {
  readonly start: number;
  readonly end: number;
}

/**
 * The parts of a text where a shell of its own has changed its folder: from the first change in
 * the shell to the end of its last command, in order of start.
 */
function ownShellMoves(invocations: readonly Invocation[]): UnknownPart[] {
  const ends = new Map<CommandScope, number>();
  const starts = new Map<CommandScope, number>();
  for (const invocation of invocations) {
    const shell = ownShellOf(invocation.scope);
    const start = invocation.words[0]?.start ?? 0;
    if (shell !== undefined) {
      ends.set(shell, Math.max(ends.get(shell) ?? 0, invocation.words.at(-1)?.end ?? start));
    }
    if (shell !== undefined && movesFolder(invocation)) {
      starts.set(shell, Math.min(starts.get(shell) ?? start, start));
    }
  }
  return [...starts]
    .map(([shell, start]) => ({ start, end: ends.get(shell) ?? start }))
    .sort((left, right) => left.start - right.start);
}

/** Whether an offset is in one of the parts, which are in order of start. */
function isInPart(parts: readonly UnknownPart[], offset: number): boolean {
  let low = 0;
  let high = parts.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((parts[middle]?.start ?? 0) < offset) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  // The parts are of outermost shells, which never overlap: the last that starts before it.
  return (parts[low - 1]?.end ?? -1) >= offset;
}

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
  const unknown = ownShellMoves(invocations);
  return (offset) => {
    if (isInPart(unknown, offset)) {
      return undefined;
    }
    const index = lastChangeBefore(changes, offset);
    return index < 0 ? from.folders : changes[index]?.folders;
  };
}
