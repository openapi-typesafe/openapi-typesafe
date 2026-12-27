import { EVERY_FILE } from "./data-destinations.js";
import type { PathNode, PathTree } from "./path-tree.js";

/**
 * The index of the files that the later shells of one file system run (shared-file-runs.ts),
 * and the questions it answers by itself, without the copies out of it (copy-runs.ts).
 */

/** A copy of files from one file system into another (`COPY --from=a /w /opt`). */
export interface FileCopy {
  /** The copied file or folder; undefined when it is not known for certain (a glob, `$V`). */
  readonly source: PathNode | undefined;
  /** Where it goes; undefined when it is not known for certain. */
  readonly destination: PathNode | undefined;
  /** Whether the source goes into the destination folder (`/opt/`, several sources). */
  readonly isIntoFolder: boolean;
}

/** A copy and the index of the file system it copies into. */
export interface CopyLink {
  readonly copy: FileCopy;
  readonly target: RunIndex;
  /**
   * The answers of the copying file system for the copied paths. Its shells all run, and are
   * all read, after those of the copied one, so an answer never changes; a copy within one
   * file system keeps none, as its own later shells are still being read.
   */
  readonly answers: Map<PathNode, boolean> | undefined;
  /**
   * Whether the copying file system may run anything under the destination, kept as the
   * answers are: a copy whose destination nothing runs is passed over in one step, so a chain
   * of copies is not followed to its end for every file.
   */
  isRunUnder?: boolean;
}

export const FILE_PREFIX = "file:";
const SEPARATOR = "/";
const ANY = "*";

export const lastSegment = (path: string): string => path.slice(path.lastIndexOf(SEPARATOR) + 1);

/** What the later shells of a file system run, indexed for the questions of earlier ones. */
export interface RunIndex {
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
  /** The copies out of this file system whose source is known, by their source. */
  readonly copiesBySource: Map<PathNode, CopyLink[]>;
  /** The copies out of this file system whose source or destination is not known. */
  readonly uncertainCopies: CopyLink[];
  /** Whether a node is a copied source or lies under one; the copies are all known first. */
  readonly underSources: Map<PathNode, boolean>;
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
export function isUnderFolder(index: RunIndex, node: PathNode | undefined): boolean {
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
export function addKey(index: RunIndex, key: string, directory: PathNode | undefined): void {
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

/** Whether the index runs a file by itself, without its copies. */
export function isOwnRun(index: RunIndex, node: PathNode | undefined, name: string): boolean {
  if (index.isEveryFileRun) {
    return true;
  }
  if (node === undefined) {
    return index.segments.has(name) || index.folders.size > 0;
  }
  return (
    index.files.has(node) || index.unresolvedSegments.has(name) || isUnderFolder(index, node.parent)
  );
}

/** Whether the index runs any file at all, as a copy whose paths are unknown may bring any. */
export const isAnyRun = (index: RunIndex): boolean =>
  index.isEveryFileRun || index.segments.size > 0 || index.folders.size > 0;
