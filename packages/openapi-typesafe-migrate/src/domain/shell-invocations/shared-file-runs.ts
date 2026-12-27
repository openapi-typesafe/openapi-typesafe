import { addCopy, isRunIn } from "./copy-runs.js";
import { isFileKey, isUnplainWord } from "./data-destinations.js";
import type { PathNode, PathTree } from "./path-tree.js";
import {
  addKey,
  FILE_PREFIX,
  type FileCopy,
  isAnyRun,
  lastSegment,
  type RunIndex,
} from "./run-index.js";

export type { FileCopy } from "./run-index.js";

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
 *
 * A file system may copy files of another one (`COPY --from=a`, a `RUN --mount` of a stage):
 * a file of `a` then runs where its copy runs. The copies of an index are asked whatever their
 * place, as every shell of the copying file system is read before those of the copied one.
 */

/** Whether the file system, or one it copies into, runs any file at all. */
function isAnyRunAtAll(index: RunIndex): boolean {
  const links = [...[...index.copiesBySource.values()].flat(), ...index.uncertainCopies];
  return isAnyRun(index) || links.some((link) => isAnyRun(link.target));
}

/** Whether a later shell may run the file of a key written by a shell run in `directory`. */
function isRun(index: RunIndex, key: string, directory: PathNode | undefined): boolean {
  if (!isFileKey(key)) {
    return false;
  }
  const path = key.slice(FILE_PREFIX.length);
  if (isUnplainWord(path)) {
    // A path with an expansion or a hole (`> "$f"`, `> {{f}}`) may be any file.
    return isAnyRunAtAll(index);
  }
  const node = index.paths.resolve(path, directory);
  return isRunIn(index, node, lastSegment(path), {
    paths: index.paths,
    followed: new Set(),
    isCut: false,
  });
}

/** The files that the later shells of one file system run, as paths of `paths`; empty at first. */
export class SharedFileRuns {
  readonly #index: RunIndex;

  constructor(paths: PathTree) {
    this.#index = {
      paths,
      files: new Set(),
      segments: new Set(),
      unresolvedSegments: new Set(),
      folders: new Set(),
      underFolders: new Map(),
      isEveryFileRun: false,
      copiesBySource: new Map(),
      uncertainCopies: [],
      underSources: new Map(),
    };
  }

  /** Adds the file keys that a shell run in `directory` runs. */
  add(keys: readonly string[], directory: PathNode | undefined): void {
    for (const key of keys.filter(isFileKey)) {
      addKey(this.#index, key, directory);
    }
  }

  /** Whether a later shell may run the file of `key`, written by a shell run in `directory`. */
  runs(key: string, directory: PathNode | undefined): boolean {
    return isRun(this.#index, key, directory);
  }

  /** Adds a copy of files of this file system into the file system of `target`. */
  link(copy: FileCopy, target: SharedFileRuns): void {
    const answers = target === this ? undefined : new Map<PathNode, boolean>();
    addCopy(this.#index, { copy, target: target.#index, answers });
  }
}
