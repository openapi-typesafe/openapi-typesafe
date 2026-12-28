import { appendAll } from "../domain/list-append.js";
import { folderOf } from "../domain/make-includes.js";
import type { Invocation } from "../domain/shell-invocations/found-invocations.js";
import { textSources } from "../domain/shell-policy/folder-timeline.js";
import { type SourceFolders, sourcingInvocations } from "../domain/shell-policy/source-paths.js";
import type { ReadContext } from "./makefile-read-context.js";
import { readingFile } from "./tool-bugs.js";

/**
 * The files that the project's scripts source, a level of sources at a time (sourced-scripts.ts):
 * each source path is read from the folders the shell is in there, after its `cd` commands
 * (folder-timeline.ts), and the sourced file runs in those folders.
 */

/** A file to read for its sources, with the folders that its source paths start from. */
export interface SourcingFile {
  readonly path: string;
  readonly from: SourceFolders;
}

/** Sets the folders of `$0` and a move apart in a key; no folder holds a line break. */
const ZERO_MARK = "\n$0";
const MOVED_MARK = "\ncd";

/** The key of a file read from some folders. */
function sourcingKey({ path, from }: SourcingFile): string {
  const zero = from.zeroFolders === undefined ? [] : [ZERO_MARK, ...from.zeroFolders];
  const moved = from.isMoved === true ? [MOVED_MARK] : [];
  return [...from.folders, ...zero, ...moved, path].join("\n");
}

/** The files that a level of files sources, each with its folders once over all levels. */
export class SourcedLevels {
  private readonly invocations = new Map<string, readonly Invocation[]>();
  private readonly seen = new Set<string>();
  private readonly context: ReadContext;
  /** The files whose sources may name each file. */
  readonly sourcers = new Map<string, Set<string>>();

  constructor(context: ReadContext) {
    this.context = context;
  }

  /** The files the level names that no level named before, with the folders of their reader. */
  next(level: readonly SourcingFile[]): SourcingFile[] {
    const fresh: SourcingFile[] = [];
    for (const { path, from } of level) {
      const own = { ...from, ownFolder: folderOf(path) };
      const sources = readingFile(path, () => textSources(this.invocationsOf(path), own));
      for (const source of sources) {
        for (const candidate of source.candidates) {
          this.sourcers.set(candidate, (this.sourcers.get(candidate) ?? new Set()).add(path));
        }
        appendAll(fresh, this.unseen(source.candidates, source.from));
      }
    }
    return fresh;
  }

  private unseen(paths: readonly string[], from: SourceFolders): SourcingFile[] {
    return paths.flatMap((path) => {
      const file = { path, from };
      const key = sourcingKey(file);
      const isSeen = this.seen.has(key);
      this.seen.add(key);
      return isSeen ? [] : [file];
    });
  }

  /** The commands of a file that may source others, read from its text once. */
  private invocationsOf(path: string): readonly Invocation[] {
    const text = this.context.texts.get(path) ?? "";
    const known = this.invocations.get(path) ?? sourcingInvocations(text);
    this.invocations.set(path, known);
    return known;
  }
}
