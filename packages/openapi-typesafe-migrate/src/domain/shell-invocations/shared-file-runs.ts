import { EVERY_FILE, isFileKey } from "./data-destinations.js";
import type { PathNode, PathTree } from "./path-tree.js";

/**
 * The files that the later shells of one file system run (the shell forms of a Dockerfile
 * stage, the steps of a CI job, the recipes of a justfile), so a shell that writes one of them
 * writes code that runs (ADR-048). The shells are read from the last to the first: each adds
 * the files it runs, and each asks, for every file it writes, whether a later shell runs it.
 * Both cost the number of keys of the shell, never the files of the other shells.
 *
 * A path is compared as the file system sees it: a relative one is resolved against the
 * working directory of its shell when the front-end knows it (`WORKDIR`,
 * `working-directory`). A path that cannot be resolved for certain matches any path with the
 * same last segment: when a written file may be the one that runs, it gets a step.
 */
export interface SharedFileRuns {
  /** Adds the file keys that a shell run in `directory` runs. */
  readonly add: (keys: readonly string[], directory: PathNode | undefined) => void;
  /** Whether a later shell may run the file of `key`, written by a shell run in `directory`. */
  readonly runs: (key: string, directory: PathNode | undefined) => boolean;
}

const FILE_PREFIX = "file:";
const SEPARATOR = "/";
const ANY = "*";

const lastSegment = (path: string): string => path.slice(path.lastIndexOf(SEPARATOR) + 1);

/** What the later shells of a file system run, indexed for the questions of earlier ones. */
interface RunIndex {
  readonly paths: PathTree;
  /** The resolved files run. */
  readonly files: Set<PathNode>;
  /** The last segments of every file run, for a written path that cannot be resolved. */
  readonly segments: Set<string>;
  /** The last segments of the files run by a path that cannot be resolved. */
  readonly unresolvedSegments: Set<string>;
  /** The resolved folders whose every file runs. */
  readonly folders: Set<PathNode>;
  /**
   * Whether a node lies under a folder that runs, as of `folders.size`: a folder only ever
   * joins, so an answer of yes stays true, and one of no is asked again once folders join.
   */
  readonly underFolders: Map<PathNode, { readonly isUnder: boolean; readonly size: number }>;
  /** Whether some shell runs any file (`sh "$f"`), or a folder whose place is unknown. */
  isEveryFileRun: boolean;
}

/** The kept answer of a node, if it still holds: yes always, no until more folders join. */
function knownUnder(index: RunIndex, node: PathNode): boolean | undefined {
  const known = index.underFolders.get(node);
  return known !== undefined && (known.isUnder || known.size === index.folders.size)
    ? known.isUnder
    : undefined;
}

/**
 * Whether `node` lies under a folder that runs, the node itself included. Each node's answer is
 * kept, so a node walks up only to the first node with a kept answer: the files written in one
 * deep folder cost its depth once, then one step each. The walk is a loop, as a tree of
 * thousands of folders would overflow the stack of a recursion.
 */
function isUnderFolder(index: RunIndex, node: PathNode | undefined): boolean {
  if (node === undefined || index.folders.size === 0) {
    return false;
  }
  const walked: PathNode[] = [];
  let isUnder = false;
  for (let at: PathNode | undefined = node; at !== undefined; at = at.parent) {
    const known = index.folders.has(at) ? true : knownUnder(index, at);
    if (known !== undefined) {
      isUnder = known;
      break;
    }
    walked.push(at);
  }
  for (const at of walked) {
    index.underFolders.set(at, { isUnder, size: index.folders.size });
  }
  return isUnder;
}

/** Adds a file key that a shell run in `directory` runs. */
function addKey(index: RunIndex, key: string, directory: PathNode | undefined): void {
  const path = key.slice(FILE_PREFIX.length);
  const isFolder = path.endsWith(ANY);
  const resolved = index.paths.resolve(isFolder ? path.slice(0, -1) : path, directory);
  if (key === EVERY_FILE || (isFolder && resolved === undefined)) {
    index.isEveryFileRun = true;
  } else if (isFolder) {
    index.folders.add(resolved as PathNode);
  } else {
    index.segments.add(lastSegment(path));
    if (resolved === undefined) {
      index.unresolvedSegments.add(lastSegment(path));
    } else {
      index.files.add(resolved);
    }
  }
}

/** Whether a later shell may run the file of a key written by a shell run in `directory`. */
function isRun(index: RunIndex, key: string, directory: PathNode | undefined): boolean {
  if (!isFileKey(key) || index.isEveryFileRun) {
    return isFileKey(key) && index.isEveryFileRun;
  }
  const path = key.slice(FILE_PREFIX.length);
  const resolved = index.paths.resolve(path, directory);
  if (resolved === undefined) {
    return index.segments.has(lastSegment(path)) || index.folders.size > 0;
  }
  return (
    index.files.has(resolved) ||
    index.unresolvedSegments.has(lastSegment(path)) ||
    isUnderFolder(index, resolved.parent)
  );
}

/** The files that the later shells of one file system run, as paths of `paths`; empty at first. */
export function sharedFileRuns(paths: PathTree): SharedFileRuns {
  const index: RunIndex = {
    paths,
    files: new Set(),
    segments: new Set(),
    unresolvedSegments: new Set(),
    folders: new Set(),
    underFolders: new Map(),
    isEveryFileRun: false,
  };
  return {
    add: (keys, directory) => {
      for (const key of keys.filter(isFileKey)) {
        addKey(index, key, directory);
      }
    },
    runs: (key, directory) => isRun(index, key, directory),
  };
}
