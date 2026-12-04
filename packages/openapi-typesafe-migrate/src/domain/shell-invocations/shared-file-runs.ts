import { EVERY_FILE, isFileKey } from "./data-destinations.js";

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
  readonly add: (keys: readonly string[], directory: string | undefined) => void;
  /** Whether a later shell may run the file of `key`, written by a shell run in `directory`. */
  readonly runs: (key: string, directory: string | undefined) => boolean;
}

const FILE_PREFIX = "file:";
const SEPARATOR = "/";
const ANY = "*";
const CURRENT = ".";
const PARENT = "..";

/** A path as the file system sees it, or undefined when its working directory is unknown. */
function resolvedPath(path: string, directory: string | undefined): string | undefined {
  const isAbsolute = path.startsWith(SEPARATOR);
  if (!isAbsolute && directory === undefined) {
    return undefined;
  }
  const joined = isAbsolute ? path : `${directory}${SEPARATOR}${path}`;
  const segments: string[] = [];
  for (const segment of joined.split(SEPARATOR)) {
    if (segment === PARENT) {
      segments.pop();
    } else if (segment !== "" && segment !== CURRENT) {
      segments.push(segment);
    }
  }
  return `${SEPARATOR}${segments.join(SEPARATOR)}`;
}

const lastSegment = (path: string): string => path.slice(path.lastIndexOf(SEPARATOR) + 1);

/** Whether `path` lies under one of `folders`: its own folders are looked up one by one. */
function isUnder(path: string, folders: ReadonlySet<string>): boolean {
  for (let at = path.indexOf(SEPARATOR); at !== -1; at = path.indexOf(SEPARATOR, at + 1)) {
    if (folders.has(path.slice(0, at + 1))) {
      return true;
    }
  }
  return false;
}

/** What the later shells of a file system run, indexed for the questions of earlier ones. */
interface RunIndex {
  /** The resolved paths of the files run. */
  readonly paths: Set<string>;
  /** The last segments of every file run, for a written path that cannot be resolved. */
  readonly segments: Set<string>;
  /** The last segments of the files run by a path that cannot be resolved. */
  readonly unresolvedSegments: Set<string>;
  /** The resolved folders whose every file runs, each with a `/` at its end. */
  readonly folders: Set<string>;
  /** Whether some shell runs any file (`sh "$f"`), or a folder whose place is unknown. */
  isEveryFileRun: boolean;
}

/** Adds a file key that a shell run in `directory` runs. */
function addKey(index: RunIndex, key: string, directory: string | undefined): void {
  const path = key.slice(FILE_PREFIX.length);
  const isFolder = path.endsWith(ANY);
  const resolved = resolvedPath(isFolder ? path.slice(0, -1) : path, directory);
  if (key === EVERY_FILE || (isFolder && resolved === undefined)) {
    index.isEveryFileRun = true;
  } else if (isFolder) {
    index.folders.add(resolved === SEPARATOR ? SEPARATOR : `${resolved}${SEPARATOR}`);
  } else {
    index.segments.add(lastSegment(path));
    if (resolved === undefined) {
      index.unresolvedSegments.add(lastSegment(path));
    } else {
      index.paths.add(resolved);
    }
  }
}

/** Whether a later shell may run the file of a key written by a shell run in `directory`. */
function isRun(index: RunIndex, key: string, directory: string | undefined): boolean {
  if (!isFileKey(key) || index.isEveryFileRun) {
    return isFileKey(key) && index.isEveryFileRun;
  }
  const path = key.slice(FILE_PREFIX.length);
  const resolved = resolvedPath(path, directory);
  if (resolved === undefined) {
    return index.segments.has(lastSegment(path)) || index.folders.size > 0;
  }
  return (
    index.paths.has(resolved) ||
    index.unresolvedSegments.has(lastSegment(path)) ||
    isUnder(resolved, index.folders)
  );
}

/** The files that the later shells of one file system run; empty at first. */
export function sharedFileRuns(): SharedFileRuns {
  const index: RunIndex = {
    paths: new Set(),
    segments: new Set(),
    unresolvedSegments: new Set(),
    folders: new Set(),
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
